import type { DbService } from '../db/db.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import { jobScope } from '../auth/scope.js';
import type { DeviceKind } from '../generated/prisma/enums.js';
import { PHOTO_ROLES, shapePhotos } from '../photos/photos.controller.js';
import { SLOTS, SLOT_LABEL, type Slot } from '../jobs/assembly.js';

// Repair history of anything with a serial number (owner's request 2026-12-11): a whole miner, or a hashboard,
// control board or PSU, whether it came in on its own or inside a miner. Each repair is shown in full (dates, who
// worked on it, fault, notes, boards and parts, chip maps, bench tests, photos, the job's timeline), so the shop can
// judge a part before taking it in and the technician sees everything done to it before.
//
// A repair touches a part when:
//  - the job is on the part itself (it was sent in), or
//  - the job is on a miner the part was inside at the time (Parts inside), or a chip map / board row names it.
// Only jobs where the part was sent in or worked on count as repairs of it; the others are listed so its whole
// story is there ("inside the miner, nothing recorded on this board").

type Tenant = ReturnType<DbService['tenant']>;

export interface HistoryDevice {
  id: string;
  kind: DeviceKind;
  model: string;
  serialNo: string;
}

/**
 * How the part was involved in a job:
 *  sent_in    the job is on this part
 *  worked_on  it was inside the miner and a chip map or board row is about it
 *  fitted     it was put into the miner in this job (as a replacement)
 *  taken_out  it came out of the miner in this job
 *  present    it was inside the miner; nothing was recorded about it
 */
export type PartRole = 'sent_in' | 'worked_on' | 'fitted' | 'taken_out' | 'present';
export const COUNTS_AS_REPAIR: readonly PartRole[] = ['sent_in', 'worked_on'];

const DAY_MS = 86_400_000;
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Chip numbers in one state on a chip map. */
export const chipsIn = (status: unknown, state: 'bad' | 'replaced' | 'suspect') =>
  Object.entries((status ?? {}) as Record<string, string>)
    .filter(([, s]) => s === state)
    .map(([n]) => Number(n))
    .sort((a, b) => a - b);

/** The job and the time the part was inside the miner overlap (open ends run to now). */
export function overlaps(job: { receivedAt: Date; dispatchedAt: Date | null }, home: { fittedAt: Date; removedAt: Date | null }) {
  const jobEnd = job.dispatchedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const homeEnd = home.removedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  return home.fittedAt.getTime() <= jobEnd && job.receivedAt.getTime() <= homeEnd;
}

/** Which role a part had in a job, from what was found about it there. */
export function roleOf(f: { sentIn: boolean; maps: number; namedRows: number; onlyAsReplacement: boolean; fitted: boolean; takenOut: boolean }): PartRole {
  if (f.sentIn) return 'sent_in';
  if (f.maps > 0 || (f.namedRows > 0 && !f.onlyAsReplacement)) return 'worked_on';
  if (f.fitted || f.onlyAsReplacement) return 'fitted';
  if (f.takenOut) return 'taken_out';
  return 'present';
}

/**
 * Full history of the given devices (usually one; several when one serial is on different kinds of part), plus
 * anything recorded under these serials before the part had a record of its own (older chip maps and board rows).
 */
export async function partHistory(dbs: DbService, me: AuthUser, input: { devices: HistoryDevice[]; serials: string[]; excludeJob?: string }) {
  const db: Tenant = dbs.tenant(me);
  const ids = input.devices.map((d) => d.id);
  const idSet = new Set(ids);
  const serials = [...new Set(input.serials.map((s) => s.trim()).filter(Boolean))];
  const serialSet = new Set(serials.map((s) => s.toLowerCase()));
  const isMine = (sn: string | null | undefined) => !!sn && serialSet.has(sn.trim().toLowerCase());
  const bySerial = <K extends string>(field: K) => serials.map((s) => ({ [field]: { equals: s, mode: 'insensitive' as const } }) as Record<K, { equals: string; mode: 'insensitive' }>);

  const [homes, inside, mapJobs, rowJobs, ownJobs, company] = await Promise.all([
    // The miners this part has been in.
    ids.length
      ? db.devicePart.findMany({
          where: { partId: { in: ids } },
          orderBy: { fittedAt: 'desc' },
          select: { id: true, partId: true, parentId: true, slot: true, fittedAt: true, removedAt: true, jobId: true, parent: { select: { id: true, kind: true, model: true, serialNo: true } } },
        })
      : [],
    // A miner: what has been inside it, now and before.
    ids.length
      ? db.devicePart.findMany({
          where: { parentId: { in: ids } },
          orderBy: { fittedAt: 'desc' },
          select: { slot: true, fittedAt: true, removedAt: true, part: { select: { id: true, kind: true, model: true, serialNo: true } } },
        })
      : [],
    db.jobChipMap.findMany({ where: { OR: [...(ids.length ? [{ boardDeviceId: { in: ids } }] : []), ...bySerial('boardSerialNo')] }, select: { jobId: true } }),
    serials.length ? db.jobComponent.findMany({ where: { OR: [...bySerial('serialNo'), ...bySerial('replacementSerialNo')] }, select: { jobId: true } }) : [],
    ids.length ? db.job.findMany({ where: { deviceId: { in: ids } }, select: { id: true } }) : [],
    dbs.raw.company.findUniqueOrThrow({ where: { id: me.companyId! }, select: { boardWarnRepairs: true, boardWarnChips: true } }),
  ]);

  // Jobs on the miners while this part was inside them.
  const parentIds = [...new Set(homes.map((h) => h.parentId))];
  const [parentJobs, slotRows] = parentIds.length
    ? await Promise.all([
        db.job.findMany({ where: { deviceId: { in: parentIds } }, select: { id: true, deviceId: true, receivedAt: true, dispatchedAt: true } }),
        db.devicePart.findMany({ where: { parentId: { in: parentIds } }, select: { parentId: true, slot: true, partId: true, removedAt: true } }),
      ])
    : [[], []];
  const jobIds = new Set<string>([...ownJobs.map((j) => j.id), ...mapJobs.map((m) => m.jobId), ...rowJobs.map((c) => c.jobId)]);
  for (const j of parentJobs) if (homes.some((h) => h.parentId === j.deviceId && overlaps(j, h))) jobIds.add(j.id);
  if (input.excludeJob) jobIds.delete(input.excludeJob);

  const jobs = jobIds.size
    ? await db.job.findMany({
        where: { id: { in: [...jobIds] } },
        orderBy: { receivedAt: 'desc' },
        select: {
          id: true, number: true, status: true, workType: true, receivedAt: true, qcPassedAt: true, dispatchedAt: true,
          reportedFault: true, workNote: true, unrepairableReason: true, deviceId: true,
          site: { select: { name: true } },
          assignee: { select: { fullName: true } },
          order: { select: { number: true } },
          device: { select: { id: true, kind: true, model: true, serialNo: true } },
          events: { orderBy: { id: 'asc' }, select: { id: true, fromStatus: true, toStatus: true, actorId: true, note: true, createdAt: true } },
          tests: { orderBy: { createdAt: 'desc' }, select: { id: true, testedOn: true, testedById: true, workDone: true, results: true, passed: true } },
          components: { select: { id: true, component: true, serialNo: true, replacementSerialNo: true, workDone: true, result: true } },
          parts: { select: { id: true, qty: true, part: { select: { name: true, sku: true } } } },
          chipMaps: {
            orderBy: { createdAt: 'asc' },
            select: { id: true, label: true, slot: true, boardDeviceId: true, boardSerialNo: true, taasDesignId: true, designName: true, layout: true, chipStatus: true, note: true, updatedAt: true },
          },
          photos: { orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, component: true, caption: true, sizeBytes: true, uploadedById: true, createdAt: true } },
        },
      })
    : [];

  const actorIds = [...new Set(jobs.flatMap((j) => [...j.events.map((e) => e.actorId), ...j.tests.map((t) => t.testedById)]).filter((a): a is string => !!a))];
  const [actors, visible] = await Promise.all([
    actorIds.length ? dbs.raw.user.findMany({ where: { id: { in: actorIds }, companyId: me.companyId! }, select: { id: true, fullName: true } }) : [],
    jobs.length ? db.job.findMany({ where: { AND: [{ id: { in: jobs.map((j) => j.id) } }, jobScope(me)] }, select: { id: true } }) : [],
  ]);
  const name = new Map(actors.map((u) => [u.id, u.fullName]));
  const canOpen = new Set(visible.map((j) => j.id));
  // Photos of every repair, so the next technician sees what was done; not for stock keepers (as on the device page).
  const seePhotos = (PHOTO_ROLES as readonly string[]).includes(me.role ?? '');

  const repairs = await Promise.all(
    jobs.map(async (j) => {
      const sentIn = idSet.has(j.deviceId);
      const home = sentIn ? null : (homes.find((h) => h.parentId === j.deviceId && overlaps(j, h)) ?? null);
      const slot = (home?.slot ?? null) as Slot | null;
      const slotLabel = slot ? SLOT_LABEL[slot] : null;
      const maps = sentIn
        ? j.chipMaps
        : j.chipMaps.filter((m) => (m.boardDeviceId && idSet.has(m.boardDeviceId)) || isMine(m.boardSerialNo) || (!!slot && !m.boardDeviceId && m.slot === slot));
      const rows = sentIn ? j.components : j.components.filter((c) => isMine(c.serialNo) || isMine(c.replacementSerialNo) || same(c.component, slotLabel));
      const onlyAsReplacement = !sentIn && rows.length > 0 && rows.every((c) => isMine(c.replacementSerialNo) && !isMine(c.serialNo) && !same(c.component, slotLabel));
      const end = j.dispatchedAt?.getTime() ?? Number.POSITIVE_INFINITY;
      // Put in during this job in place of another part (the row it replaced was closed at the same moment).
      const fitted =
        !!home && home.jobId === j.id &&
        slotRows.some((r) => r.parentId === home.parentId && r.slot === home.slot && r.partId !== home.partId && !!r.removedAt && Math.abs(r.removedAt.getTime() - home.fittedAt.getTime()) < 1000);
      const takenOut = !!home?.removedAt && home.removedAt.getTime() >= j.receivedAt.getTime() && home.removedAt.getTime() <= end;
      const role = roleOf({ sentIn, maps: maps.length, namedRows: rows.length, onlyAsReplacement, fitted, takenOut });
      const mapLabels = maps.map((m) => m.label);
      const photos = sentIn ? j.photos : j.photos.filter((p) => same(p.component, slotLabel) || mapLabels.some((l) => same(p.component, l)));
      const replaced = maps.reduce((n, m) => n + chipsIn(m.chipStatus, 'replaced').length, 0);
      const started = j.events.find((e) => e.toStatus === 'in_repair')?.createdAt ?? null;
      return {
        jobId: j.id,
        number: j.number,
        order: j.order.number,
        status: j.status,
        workType: j.workType,
        canOpen: canOpen.has(j.id),
        role,
        counts: COUNTS_AS_REPAIR.includes(role),
        slot,
        /** The job's device: the part itself, or the miner it was inside. */
        device: j.device,
        site: j.site.name,
        technician: j.assignee?.fullName ?? null,
        receivedAt: j.receivedAt,
        startedAt: started,
        qcPassedAt: j.qcPassedAt,
        dispatchedAt: j.dispatchedAt,
        reportedFault: j.reportedFault,
        workNote: j.workNote,
        rejectReason: j.unrepairableReason,
        chipsReplaced: replaced,
        maps: maps.map((m) => ({
          id: m.id, label: m.label, slot: m.slot, boardSerialNo: m.boardSerialNo, designId: m.taasDesignId, designName: m.designName,
          layout: m.layout, chipStatus: m.chipStatus, note: m.note, updatedAt: m.updatedAt,
          replaced: chipsIn(m.chipStatus, 'replaced'), bad: chipsIn(m.chipStatus, 'bad'), suspect: chipsIn(m.chipStatus, 'suspect'),
        })),
        components: rows,
        tests: j.tests.map(({ testedById, ...t }) => ({ ...t, testedBy: name.get(testedById) ?? null })),
        /** Parts from stock used in the job. On a miner job they were for the whole machine, not only this part. */
        parts: j.parts,
        partsForWholeMiner: !sentIn,
        photos: seePhotos ? await shapePhotos(db, me, photos, null) : [],
        events: j.events.map((e) => ({ ...e, id: e.id.toString(), by: e.actorId ? (name.get(e.actorId) ?? null) : null })),
      };
    }),
  );

  const counted = repairs.filter((r) => r.counts);
  const chipsReplaced = counted.reduce((n, r) => n + r.chipsReplaced, 0);
  const positions = new Set(counted.flatMap((r) => r.maps.flatMap((m) => m.replaced.map((c) => `${m.designId}:${c}`)))).size;
  const limits = { repairs: company.boardWarnRepairs, chips: company.boardWarnChips };
  const lastSince = counted[0]?.receivedAt ?? null;
  return {
    repairs: counted.length,
    chipsReplaced,
    positions,
    lastAt: lastSince,
    /** Days since the last repair, for "back again after N days". */
    daysSinceLast: lastSince ? Math.floor((Date.now() - lastSince.getTime()) / DAY_MS) : null,
    warn: counted.length >= limits.repairs || chipsReplaced >= limits.chips,
    limits,
    history: repairs,
    fittedIn: homes.map((h) => ({ minerId: h.parent.id, minerModel: h.parent.model, minerSerial: h.parent.serialNo, slot: h.slot, from: h.fittedAt, to: h.removedAt })),
    // In slot order (hashboards 1-3, control board, PSU), newest first within a slot.
    parts: [...inside].sort((a, b) => SLOTS.indexOf(a.slot as Slot) - SLOTS.indexOf(b.slot as Slot)).map((p) => ({ slot: p.slot, id: p.part.id, kind: p.part.kind, model: p.part.model, serialNo: p.part.serialNo, since: p.fittedAt, to: p.removedAt })),
  };
}
