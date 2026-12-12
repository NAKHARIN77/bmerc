import { z } from 'zod';
import type { DbService } from '../db/db.service.js';
import { PartsBody, SLOTS, SLOT_LABEL, setParts } from './assembly.js';
import { AccessoriesBody, accessoriesLine, tidyAccessories } from './accessories.js';
import { chipPartFor } from '../chip-maps/chip-stock.js';
import { conflict, forbidden, notFound } from '../common/http.js';
import { limitsFor, monthStart } from '../common/limits.js';
import { TEAM_ROLES, type AuthUser } from '../auth/auth-user.js';
import { DeviceKind, JobPriority } from '../generated/prisma/enums.js';
import type { TenantTx } from '../prisma/tenant.js';
import { jobNumber } from './workflow.js';

// Receiving devices (intake). An order is what a customer sends in at one time; each device in it is an item,
// and each item is a job. Used by POST /orders (several items), POST /orders/:id/items and POST /jobs (one item).

const text = (max: number) => z.string().trim().max(max);

/** One device coming in. */
export const ItemBody = z.object({
  kind: z.enum(DeviceKind),
  model: text(120).min(2),
  minerModelId: z.uuid().nullable().optional(), // picked from the miner model list; model is then its name
  // Stored in capitals, so "abc123" and "ABC123" are one device.
  serialNo: text(120).min(1).toUpperCase(),
  hashrateTh: z.number().min(0).max(100_000).nullable().optional(),
  reportedFault: text(2000).min(3),
  priority: z.enum(JobPriority).default('normal'),
  assigneeId: z.uuid().nullable().optional(),
  // A whole miner: serials of the parts inside, if the shop types them now (optional; the technician can later).
  parts: PartsBody.optional(),
  // What came with it: box, power cord, cables (accessories.ts).
  accessories: AccessoriesBody.default([]),
});
export type Item = z.infer<typeof ItemBody>;

export interface IntakeContext {
  companyId: string;
  /** Year in the company's timezone, for TK- and RO- numbers. */
  year: number;
  /** Credits per month under the plan (null = no limit). */
  maxJobsPerMonth: number | null;
}

/** RO-2026-0042: year plus a per-company counter, at least 4 digits. */
export const orderNumber = (year: number, n: number) => `RO-${year}-${String(n).padStart(4, '0')}`;

/** Read once before the transaction: the plan's limit and the year for new numbers. */
export async function intakeContext(db: DbService, companyId: string): Promise<IntakeContext> {
  const { maxJobsPerMonth } = await limitsFor(db.raw, companyId);
  const company = await db.raw.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
  const year = Number(new Intl.DateTimeFormat('en', { timeZone: company.timezone, year: 'numeric' }).format(new Date()));
  return { companyId, year, maxJobsPerMonth };
}

/** Next value of a per-company counter (job:2026, order:2026, rinv:2026). */
export async function nextNumber(tx: TenantTx, companyId: string, key: string) {
  const [{ value }] = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO counters (company_id, key, value) VALUES (${companyId}::uuid, ${key}, 1)
    ON CONFLICT (company_id, key) DO UPDATE SET value = counters.value + 1
    RETURNING value`;
  return value;
}

/** For a customer saved before email was required: given with the new order, it is saved on the customer. */
export const CustomerEmail = z.string().trim().max(200).pipe(z.email()).optional();

/**
 * The site is open, the customer exists and has an email (for the tracking link), and this month's credits are
 * not used up. A customer without an email gets the one sent with the order.
 */
export async function assertCanReceive(tx: TenantTx, ctx: IntakeContext, at: { siteId: string; customerId: string; customerEmail?: string }, requireEmail = true) {
  const [site, customer] = await Promise.all([
    tx.site.findUnique({ where: { id: at.siteId }, select: { status: true } }),
    tx.customer.findUnique({ where: { id: at.customerId }, select: { id: true, email: true } }),
  ]);
  if (!site) throw notFound('Site');
  if (site.status === 'inactive') throw conflict('SITE_INACTIVE', 'This site is inactive. Pick another site');
  if (!customer) throw notFound('Customer');
  if (!customer.email && requireEmail) {
    if (!at.customerEmail) throw conflict('CUSTOMER_EMAIL_REQUIRED', "Add the customer's email. The tracking link is sent there");
    await tx.customer.update({ where: { id: customer.id }, data: { email: at.customerEmail! } });
  }
  // Credits are taken when a job passes QC; when this month's credits are used up, no new devices come in.
  if (ctx.maxJobsPerMonth !== null) {
    const used = (await tx.job.aggregate({ where: { chargedAt: { gte: monthStart() } }, _sum: { creditsCharged: true } }))._sum.creditsCharged ?? 0;
    if (used >= ctx.maxJobsPerMonth) {
      throw conflict('QUOTA_CREDITS', `This month's ${ctx.maxJobsPerMonth} credits are used up. Upgrade the plan to receive more devices`, { limit: ctx.maxJobsPerMonth, used });
    }
  }
}

/** Open an empty order. Items are added with receiveItem in the same transaction. */
export async function openOrder(tx: TenantTx, me: AuthUser, ctx: IntakeContext, o: { customerId: string; siteId: string; note?: string | null }) {
  const n = await nextNumber(tx, ctx.companyId, `order:${ctx.year}`);
  return tx.repairOrder.create({
    data: { companyId: ctx.companyId, number: orderNumber(ctx.year, n), customerId: o.customerId, siteId: o.siteId, note: o.note || null, createdById: me.id },
    select: { id: true, number: true, customerId: true, siteId: true },
  });
}

/**
 * Add one device to an order and open its job. `index` is the item's place in the request, sent back with
 * an error so the form can point at the right row.
 */
export async function receiveItem(
  tx: TenantTx,
  db: DbService,
  me: AuthUser,
  ctx: IntakeContext,
  order: { id: string; customerId: string; siteId: string },
  b: Item,
  index = 0,
) {
  const { companyId } = ctx;
  // A model picked from the list wins; a typed name that matches the list is linked too.
  const listed = b.minerModelId
    ? await tx.minerModel.findUnique({ where: { id: b.minerModelId }, select: { id: true, name: true } })
    : await tx.minerModel.findFirst({
        where: { name: { equals: b.model, mode: 'insensitive' } },
        select: { id: true, name: true },
        orderBy: { companyId: { sort: 'asc', nulls: 'last' } }, // the company's own model first
      });
  if (b.minerModelId && !listed) throw notFound('Miner model');
  const model = listed?.name ?? b.model;
  const minerModelId = listed?.id ?? null;
  const assigneeName = b.assigneeId ? await assertAssignee(tx, db, me, b.assigneeId, order.siteId) : null;

  if (b.parts && b.kind !== 'miner') throw conflict('PARTS_ONLY_MINER', 'Only a whole miner has parts inside', { item: index });
  // One device per serial and kind. A device sent in again keeps its history and QR code.
  // Upper or lower case is the same serial: "hb-001" finds the board first received as "HB-001".
  let device = await tx.device.findFirst({
    where: { kind: b.kind, serialNo: { equals: b.serialNo, mode: 'insensitive' } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  if (device) {
    const open = await tx.job.findFirst({ where: { deviceId: device.id, status: { not: 'dispatched' } }, select: { number: true } });
    if (open) throw conflict('DEVICE_IN_REPAIR', `Serial ${b.serialNo} is already in job ${open.number}`, { number: open.number, item: index });
    await tx.device.update({ where: { id: device.id }, data: { customerId: order.customerId, model, minerModelId, ...(b.hashrateTh != null ? { hashrateTh: b.hashrateTh } : {}) } });
  } else {
    device = await tx.device.create({
      data: { companyId, customerId: order.customerId, kind: b.kind, model, minerModelId, serialNo: b.serialNo, hashrateTh: b.hashrateTh ?? null },
      select: { id: true },
    });
  }

  const n = await nextNumber(tx, companyId, `job:${ctx.year}`);
  const created = await tx.job.create({
    data: {
      companyId, orderId: order.id, number: jobNumber(ctx.year, n), deviceId: device.id, customerId: order.customerId, siteId: order.siteId,
      assigneeId: b.assigneeId ?? null, priority: b.priority, reportedFault: b.reportedFault, // work type: decided at QC
      accessories: tidyAccessories(b.accessories),
    },
    select: { id: true, number: true },
  });
  await tx.jobEvent.create({ data: { companyId, jobId: created.id, fromStatus: null, toStatus: 'todo', actorId: me.id, note: assigneeName ? `Device received, assigned to ${assigneeName}` : 'Device received' } });
  if (b.accessories.length) {
    await tx.jobEvent.create({ data: { companyId, jobId: created.id, fromStatus: 'todo', toStatus: 'todo', actorId: me.id, note: `Received with it: ${accessoriesLine(tidyAccessories(b.accessories))}` } });
  }
  if (b.parts) {
    const lines = await setParts(tx, companyId, me.id, { id: device.id, model, customerId: order.customerId }, b.parts, { jobId: created.id, emptyClears: false });
    if (lines.length) await tx.jobEvent.create({ data: { companyId, jobId: created.id, fromStatus: 'todo', toStatus: 'todo', actorId: me.id, note: `Parts inside: ${lines.join('; ')}` } });
  }
  // After Parts inside, so copied chip maps go to the boards that are in the miner now.
  await copyChipMaps(tx, companyId, me.id, created.id, { id: device.id, kind: b.kind });
  return created;
}

/** Assignee must be an active technician in a team at the job's site; a head technician picks only from their team. */
export async function assertAssignee(tx: TenantTx, db: DbService, me: AuthUser, userId: string, siteId: string) {
  const u = await db.raw.user.findFirst({
    where: { id: userId, companyId: me.companyId!, isActive: true, role: { in: TEAM_ROLES } },
    select: { fullName: true, teamId: true },
  });
  const team = u?.teamId ? await tx.team.findUnique({ where: { id: u.teamId }, select: { id: true, siteId: true } }) : null;
  if (!u || !team || team.siteId !== siteId) throw conflict('BAD_ASSIGNEE', 'Pick a technician from a team at this site');
  if (me.role === 'head_technician' && team.id !== me.teamId) throw forbidden('You can only assign technicians in your own team');
  return u.fullName;
}

/**
 * A device sent in again starts with the chip maps of its last repair here (owner's requests 2026-12-10 and
 * 2026-12-11): same board design and board, chips blank. Chips replaced before still show outlined on the map
 * (board history), so the technician sees at once where the board was reworked.
 *  - A hashboard on its own: its last chip map anywhere, in its own job or in a miner it was inside.
 *  - A miner: the maps of its last repair, each on the board that is in that slot now; then, for a board inside
 *    with no map yet, that board's own last map (it may have been repaired on its own in between).
 */
async function copyChipMaps(tx: TenantTx, companyId: string, actorId: string, jobId: string, device: { id: string; kind: DeviceKind }) {
  const pick = { label: true, slot: true, boardDeviceId: true, boardSerialNo: true, taasDesignId: true, designVersion: true, designName: true, layout: true, chipPartId: true, job: { select: { number: true } } } as const;
  const lastMapOf = (board: { id: string; serialNo: string }) =>
    tx.jobChipMap.findFirst({
      where: {
        jobId: { not: jobId },
        // Drawn for this board, typed with its serial, or drawn in a job on this board itself (older maps).
        OR: [{ boardDeviceId: board.id }, { boardSerialNo: { equals: board.serialNo, mode: 'insensitive' } }, { job: { deviceId: board.id } }],
      },
      orderBy: { createdAt: 'desc' },
      select: pick,
    });
  type Copy = { label: string; slot: string | null; boardDeviceId: string | null; boardSerialNo: string | null; taasDesignId: string; designVersion: number; designName: string; layout: unknown; chipPartId: string | null; from: string };
  const copies: Copy[] = [];

  if (device.kind === 'hashboard') {
    const board = await tx.device.findUniqueOrThrow({ where: { id: device.id }, select: { id: true, serialNo: true } });
    const last = await lastMapOf(board);
    if (last) copies.push({ ...last, label: last.slot ? 'Hashboard' : last.label, slot: null, boardDeviceId: board.id, boardSerialNo: board.serialNo, from: last.job.number });
  } else {
    const inside = device.kind === 'miner'
      ? await tx.devicePart.findMany({ where: { parentId: device.id, removedAt: null, slot: { in: ['hb1', 'hb2', 'hb3'] } }, select: { slot: true, part: { select: { id: true, serialNo: true } } } })
      : [];
    const inSlot = new Map(inside.map((p) => [p.slot, p.part]));
    const before = await tx.job.findFirst({
      where: { deviceId: device.id, id: { not: jobId }, chipMaps: { some: {} } },
      orderBy: { receivedAt: 'desc' },
      select: { number: true, chipMaps: { orderBy: { createdAt: 'asc' }, select: pick } },
    });
    for (const m of before?.chipMaps ?? []) {
      const now = m.slot ? inSlot.get(m.slot) : undefined;
      copies.push({ ...m, ...(m.slot ? { boardDeviceId: now?.id ?? null, boardSerialNo: now?.serialNo ?? null } : {}), from: before!.number });
    }
    for (const slot of SLOTS.filter((s) => s.startsWith('hb'))) {
      const board = inSlot.get(slot);
      if (!board || copies.some((c) => c.slot === slot || c.boardDeviceId === board.id)) continue;
      const last = await lastMapOf(board);
      if (last) copies.push({ ...last, label: SLOT_LABEL[slot], slot, boardDeviceId: board.id, boardSerialNo: board.serialNo, from: last.job.number });
    }
  }

  const minerModelId = copies.length ? (await tx.device.findUniqueOrThrow({ where: { id: device.id }, select: { minerModelId: true } })).minerModelId : null;
  for (const m of copies.slice(0, 10)) {
    // The spare chip for its replaced chips (chip-stock.ts): the one used last time if still in the catalog, else
    // matched from the chip the board design names. Nothing is taken until chips are marked replaced.
    const kept = m.chipPartId && (await tx.part.findFirst({ where: { id: m.chipPartId, isActive: true }, select: { id: true } }));
    const chipPartId = kept ? kept.id : await chipPartFor(tx, { designChip: (m.layout as { asicModel?: string | null } | null)?.asicModel, minerModelId });
    await tx.jobChipMap.create({
      data: {
        companyId, jobId, label: m.label, slot: m.slot, boardDeviceId: m.boardDeviceId, boardSerialNo: m.boardSerialNo, taasDesignId: m.taasDesignId,
        designVersion: m.designVersion, designName: m.designName, layout: m.layout ?? {}, chipStatus: {}, chipPartId, note: `Copied from ${m.from}`, createdById: actorId,
      },
    });
  }
  if (copies.length) {
    const from = [...new Set(copies.map((c) => c.from))].join(', ');
    await tx.jobEvent.create({ data: { companyId, jobId, fromStatus: 'todo', toStatus: 'todo', actorId, note: `Chip maps copied from ${from}: ${Math.min(copies.length, 10)}` } });
  }
}
