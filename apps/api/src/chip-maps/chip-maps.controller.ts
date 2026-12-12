import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../db/db.service.js';
import { conflict, forbidden, notFound, parse } from '../common/http.js';
import { uuid } from '../common/paging.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { COMPANY_ROLES, type AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import type { TenantTx } from '../prisma/tenant.js';
import type { DeviceKind, JobStatus } from '../generated/prisma/enums.js';
import { canWork } from '../jobs/permissions.js';
import { getBoardDesign, listBoardDesigns } from './taas.js';
import { setParts, SLOT_LABEL, type Slot } from '../jobs/assembly.js';
import { AuditService } from '../audit/audit.service.js';
import { isChip } from '../jobs/work-type.js';
import { chipPartFor, syncChipStock } from './chip-stock.js';

const text = (max: number) => z.string().trim().max(max);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface WritableJob {
  id: string;
  number: string;
  status: JobStatus;
  assigneeId: string | null;
  siteId: string;
  customerId: string;
  device: { id: string; kind: DeviceKind; model: string; serialNo: string; minerModelId: string | null };
}
const CHIP_STATES = ['bad', 'replaced', 'suspect'] as const;
const MAX_MAPS_PER_JOB = 10;

const ListQuery = z.object({ q: text(100).optional(), asicModel: text(50).optional() });
const BOARD_SLOTS = ['hb1', 'hb2', 'hb3'] as const;
const CreateBody = z.object({
  designId: z.uuid(),
  // On a whole miner: which hashboard. Its serial comes from Parts inside, so nobody types it twice.
  slot: z.enum(BOARD_SLOTS).nullable().optional(),
  label: text(60).min(1).optional(),
  // Only needed when the board's serial is not known yet (then it is saved to Parts inside too).
  boardSerialNo: text(120).toUpperCase().nullable().optional(),
});
const UpdateBody = z.object({
  label: text(60).min(1).optional(),
  boardSerialNo: text(120).toUpperCase().nullable().optional(),
  note: text(2000).nullable().optional(),
  chipStatus: z.record(z.string().regex(/^\d{1,4}$/), z.enum(CHIP_STATES)).optional(),
  // The spare chip the replaced chips come out of stock as; null: not taken from stock (chip-stock.ts).
  chipPartId: z.uuid().nullable().optional(),
});

/** TAAS hashboard layouts, for picking the board a chip map is drawn on. */
@Controller('board-designs')
export class BoardDesignsController {
  @Roles(...COMPANY_ROLES)
  @Get()
  list(@Query() query: unknown) {
    return listBoardDesigns(parse(ListQuery, query));
  }

  @Roles(...COMPANY_ROLES)
  @Get(':id')
  get(@Param('id') id: string) {
    return getBoardDesign(parse(uuid, id));
  }
}

/** Chip maps on a job: one per hashboard worked on, drawn from a TAAS board design. */
@Controller('jobs')
export class ChipMapsController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Spare chips in the catalog, with how many are left at the job's site: the choice on each chip map. */
  @Roles(...COMPANY_ROLES)
  @Get(':id/chip-parts')
  async chipParts(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const db = this.db.tenant(me);
    const job = await db.job.findFirst({ where: { AND: [{ id: parse(uuid, id) }, jobScope(me)] }, select: { siteId: true, device: { select: { minerModelId: true } } } });
    if (!job) throw notFound('Job');
    const parts = (
      await db.part.findMany({
        where: { isActive: true },
        select: { id: true, sku: true, name: true, category: true, modelIds: true, stock: { where: { siteId: job.siteId }, select: { qty: true } } },
        orderBy: { name: 'asc' },
      })
    ).filter(isChip);
    const mm = job.device.minerModelId;
    return parts.map((p) => ({ id: p.id, sku: p.sku, name: p.name, left: p.stock[0]?.qty ?? 0, fits: !!mm && p.modelIds.includes(mm) }));
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Post(':id/chip-maps')
  async create(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(CreateBody, body);
    // Fetch outside the transaction: TAAS can take a moment and the job row stays locked meanwhile otherwise.
    const design = await getBoardDesign(b.designId);
    return this.db.tenantTx(me, async (tx) => {
      const job = await this.writableJob(tx, me, id);
      if ((await tx.jobChipMap.count({ where: { jobId: job.id } })) >= MAX_MAPS_PER_JOB) {
        throw conflict('CHIP_MAP_LIMIT', `A job can have at most ${MAX_MAPS_PER_JOB} chip maps`);
      }
      const board = await this.boardFor(tx, me, job, b.slot ?? null, b.boardSerialNo ?? null);
      const label = b.label || (board.slot ? SLOT_LABEL[board.slot] : 'Hashboard');
      if (board.slot && (await tx.jobChipMap.count({ where: { jobId: job.id, slot: board.slot } }))) {
        throw conflict('CHIP_MAP_TWICE', `${SLOT_LABEL[board.slot]} already has a chip map in this job`);
      }
      return tx.jobChipMap.create({
        data: {
          companyId: me.companyId!, jobId: job.id, label, boardSerialNo: board.serial, boardDeviceId: board.id, slot: board.slot,
          taasDesignId: design.id, designVersion: design.version, designName: design.name,
          chipPartId: await chipPartFor(tx, { designChip: design.asicModel, minerModelId: job.device.minerModelId }),
          layout: { grid: design.grid, chips: design.chips, tempSensors: design.tempSensors, asicModel: design.asicModel, manufacturer: design.manufacturer },
          createdById: me.id,
        },
        select: { id: true },
      });
    });
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Put(':id/chip-maps/:mapId')
  async update(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('mapId') mapId: string, @Body() body: unknown) {
    const b = parse(UpdateBody, body);
    const out = await this.db.tenantTx(me, async (tx) => {
      const job = await this.writableJob(tx, me, id);
      const map = await tx.jobChipMap.findFirst({ where: { id: parse(uuid, mapId), jobId: job.id }, select: { id: true, label: true, layout: true, slot: true, boardDeviceId: true, boardSerialNo: true, chipPartId: true, chipStatus: true } });
      if (!map) throw notFound('Chip map');
      // A serial typed on a map that has no board yet (older maps, or a slot whose serial was not known).
      let board: { id: string | null; serial: string | null } | null = null;
      if (b.boardSerialNo !== undefined && (b.boardSerialNo || null) !== map.boardSerialNo) {
        if (map.boardDeviceId) throw conflict('BOARD_FIXED', map.slot ? `This map is for ${SLOT_LABEL[map.slot as Slot]}. Change its serial under Parts inside` : 'This map is for the board of this job');
        board = await this.boardFor(tx, me, job, (map.slot as Slot | null) ?? null, b.boardSerialNo || null);
      }
      if (b.chipStatus) {
        const nums = new Set(((map.layout as { chips?: Array<{ num: number }> }).chips ?? []).map((c) => String(c.num)));
        const unknown = Object.keys(b.chipStatus).filter((k) => !nums.has(k));
        if (unknown.length) throw conflict('UNKNOWN_CHIP', `Chip ${unknown[0]} is not on this board`);
      }
      if (b.chipPartId) {
        const part = await tx.part.findUnique({ where: { id: b.chipPartId }, select: { name: true, category: true, isActive: true } });
        if (!part) throw notFound('Part');
        if (!part.isActive) throw conflict('PART_INACTIVE', 'This part is no longer in the catalog');
        if (!isChip(part)) throw conflict('NOT_A_CHIP', `${part.name} is not a chip`);
      }
      await tx.jobChipMap.update({
        where: { id: map.id },
        data: {
          ...(b.label !== undefined && { label: b.label }),
          ...(board && { boardSerialNo: board.serial, boardDeviceId: board.id }),
          ...(b.note !== undefined && { note: b.note || null }),
          ...(b.chipStatus !== undefined && { chipStatus: b.chipStatus }),
          ...(b.chipPartId !== undefined && { chipPartId: b.chipPartId }),
        },
      });
      const lines = await syncChipStock(tx, { companyId: me.companyId!, id: me.id }, job, {
        id: map.id, label: map.label,
        chipPartId: b.chipPartId !== undefined ? b.chipPartId : map.chipPartId,
        chipStatus: b.chipStatus ?? map.chipStatus,
      });
      await this.stockEvent(tx, me, job, map.label, lines);
      return { job, lines };
    });
    await this.auditStock(me, out.job, out.lines);
    return { ok: true, stock: out.lines };
  }

  @Roles('company_admin', 'site_manager', 'head_technician', 'technician')
  @Delete(':id/chip-maps/:mapId')
  @HttpCode(204)
  async remove(@CurrentUser() me: AuthUser, @Param('id') id: string, @Param('mapId') mapId: string) {
    const out = await this.db.tenantTx(me, async (tx) => {
      const job = await this.writableJob(tx, me, id);
      const map = await tx.jobChipMap.findFirst({ where: { id: parse(uuid, mapId), jobId: job.id }, select: { id: true, label: true } });
      if (!map) throw notFound('Chip map');
      // Its chips go back to stock first.
      const lines = await syncChipStock(tx, { companyId: me.companyId!, id: me.id }, job, { id: map.id, label: map.label, chipPartId: null, chipStatus: {} });
      await tx.jobChipMap.delete({ where: { id: map.id } });
      await this.stockEvent(tx, me, job, map.label, lines);
      return { job, lines };
    });
    await this.auditStock(me, out.job, out.lines);
  }

  private async stockEvent(tx: TenantTx, me: AuthUser, job: WritableJob, label: string, lines: string[]) {
    if (!lines.length) return;
    await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Chip map ${label}: ${lines.join('; ')}` } });
  }

  private async auditStock(me: AuthUser, job: WritableJob, lines: string[]) {
    if (!lines.length) return;
    await this.audit.log({ companyId: me.companyId, actorUserId: me.id, action: 'stock.chip_map', entityType: 'job', entityId: job.id, after: { number: job.number, changes: lines } });
  }

  /**
   * The board a chip map is for (owner's request 2026-12-11):
   *  - a job on a single hashboard: that board;
   *  - a job on a whole miner, with a slot: the board in that slot under Parts inside. A serial typed for a slot that
   *    has none yet is saved to Parts inside too, so it is typed once;
   *  - otherwise a typed serial: that hashboard's record (made if it is new).
   */
  private async boardFor(tx: TenantTx, me: AuthUser, job: WritableJob, slot: Slot | null, typed: string | null) {
    const serial = typed?.trim() || null;
    if (job.device.kind === 'hashboard') return { id: job.device.id, serial: job.device.serialNo, slot: null };
    if (job.device.kind === 'miner' && slot) {
      const current = () => tx.devicePart.findFirst({ where: { parentId: job.device.id, slot, removedAt: null }, select: { part: { select: { id: true, serialNo: true } } } });
      let inSlot = await current();
      if (inSlot && serial && !same(inSlot.part.serialNo, serial)) {
        throw conflict('SLOT_SERIAL_MISMATCH', `${SLOT_LABEL[slot]} is ${inSlot.part.serialNo} under Parts inside. Change it there if the board is different`);
      }
      if (!inSlot && serial) {
        const lines = await setParts(tx, me.companyId!, me.id, { id: job.device.id, model: job.device.model, customerId: job.customerId }, { [slot]: serial }, { jobId: job.id, emptyClears: false });
        if (lines.length) {
          await tx.jobEvent.create({ data: { companyId: me.companyId!, jobId: job.id, fromStatus: job.status, toStatus: job.status, actorId: me.id, note: `Parts inside: ${lines.join('; ')}` } });
        }
        inSlot = await current();
      }
      return { id: inSlot?.part.id ?? null, serial: inSlot?.part.serialNo ?? null, slot };
    }
    if (!serial) return { id: null, serial: null, slot: null };
    let board = await tx.device.findFirst({ where: { kind: 'hashboard', serialNo: { equals: serial, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: { id: true, serialNo: true } });
    board ??= await tx.device.create({
      data: { companyId: me.companyId!, customerId: job.customerId, kind: 'hashboard', model: `${job.device.model} hashboard`, serialNo: serial },
      select: { id: true, serialNo: true },
    });
    return { id: board.id, serial: board.serialNo, slot: null };
  }

  /** The job, locked, if this user may still change its work record (same rule as components and notes). */
  private async writableJob(tx: TenantTx, me: AuthUser, id: string): Promise<WritableJob> {
    const jobId = parse(uuid, id);
    await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
    const job = await tx.job.findFirst({
      where: { AND: [{ id: jobId }, jobScope(me)] },
      select: { id: true, number: true, status: true, assigneeId: true, siteId: true, customerId: true, device: { select: { id: true, kind: true, model: true, serialNo: true, minerModelId: true } } },
    });
    if (!job) throw notFound('Job');
    if (!canWork(me, job) || (me.role === 'technician' && job.assigneeId !== me.id)) throw forbidden('You cannot change this job');
    return job;
  }
}
