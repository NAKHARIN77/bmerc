import { z } from 'zod';
import { conflict } from '../common/http.js';
import type { TenantTx } from '../prisma/tenant.js';
import type { DeviceKind } from '../generated/prisma/enums.js';

// Parts inside a whole miner (owner's feedback 2026-12-09, items 3 and 4): three hashboards, a control board and a
// PSU, each with its own serial number. Each part is a device of its own kind; device_parts says which miner it is
// in and since when. Serials can be typed at intake (optional) and by the technician on the job.

export const SLOTS = ['hb1', 'hb2', 'hb3', 'ctrl', 'psu'] as const;
export type Slot = (typeof SLOTS)[number];

export const SLOT_KIND: Record<Slot, DeviceKind> = { hb1: 'hashboard', hb2: 'hashboard', hb3: 'hashboard', ctrl: 'control_board', psu: 'psu' };
export const SLOT_LABEL: Record<Slot, string> = { hb1: 'Hashboard 1', hb2: 'Hashboard 2', hb3: 'Hashboard 3', ctrl: 'Control board', psu: 'PSU' };

/** The slot a "Boards worked on" row means, from its name on the test page ("Hashboard 2", "Power supply"). */
export function slotOfComponent(name: string): Slot | null {
  const n = name.trim().toLowerCase();
  if (n === 'power supply' || n === 'psu') return 'psu';
  return SLOTS.find((s) => SLOT_LABEL[s].toLowerCase() === n) ?? null;
}

const serial = z.string().trim().max(120).toUpperCase().nullable().optional(); // serials are stored in capitals
/** Serial per slot. Missing = leave as it is; empty or null = the slot is empty now (on the job page only). */
export const PartsBody = z.object({ hb1: serial, hb2: serial, hb3: serial, ctrl: serial, psu: serial });
export type PartsBody = z.infer<typeof PartsBody>;

interface Miner {
  id: string;
  model: string;
  customerId: string;
}

/**
 * Record what is inside a miner now. A changed serial closes the old row (the part came out) and opens a new one;
 * a part that was in another miner is moved, and its old row stays as history. `emptyClears`: an empty field takes
 * the part out (job page); at intake an empty field only means "not typed". Returns lines for the job history.
 */
export async function setParts(
  tx: TenantTx,
  companyId: string,
  actorId: string,
  miner: Miner,
  parts: PartsBody,
  opts: { jobId: string | null; emptyClears: boolean },
): Promise<string[]> {
  const wanted = SLOTS.filter((s) => parts[s] !== undefined).map((s) => ({ slot: s, sn: parts[s]?.trim() || null }));
  const typed = wanted.filter((w) => w.sn);
  const twice = typed.find((w, i) => typed.findIndex((x) => SLOT_KIND[x.slot] === SLOT_KIND[w.slot] && x.sn!.toLowerCase() === w.sn!.toLowerCase()) !== i);
  if (twice) throw conflict('PART_TWICE', `Serial ${twice.sn} is typed in two places`, { slot: twice.slot });

  const open = await tx.devicePart.findMany({
    where: { parentId: miner.id, removedAt: null },
    select: { id: true, slot: true, part: { select: { serialNo: true } } },
  });
  const now = new Date();
  const lines: string[] = [];
  for (const { slot, sn } of wanted) {
    const current = open.find((o) => o.slot === slot);
    if (!sn && !opts.emptyClears) continue;
    if (current && sn && current.part.serialNo.toLowerCase() === sn.toLowerCase()) continue;
    if (!current && !sn) continue;
    if (current) await tx.devicePart.update({ where: { id: current.id }, data: { removedAt: now } });
    if (!sn) {
      lines.push(`${SLOT_LABEL[slot]}: ${current!.part.serialNo} taken out`);
      continue;
    }
    const kind = SLOT_KIND[slot];
    let part = await tx.device.findFirst({ where: { kind, serialNo: { equals: sn, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' }, select: { id: true, serialNo: true } });
    if (!part) {
      part = await tx.device.create({
        data: { companyId, customerId: miner.customerId, kind, model: `${miner.model} ${kind === 'hashboard' ? 'hashboard' : SLOT_LABEL[slot].toLowerCase()}`, serialNo: sn },
        select: { id: true, serialNo: true },
      });
    }
    // In another miner (or another slot of this one) until now: it moves here; the old row stays as history.
    await tx.devicePart.updateMany({ where: { partId: part.id, removedAt: null }, data: { removedAt: now } });
    await tx.devicePart.create({ data: { companyId, parentId: miner.id, partId: part.id, slot, jobId: opts.jobId, fittedAt: now, createdById: actorId } });
    // A chip map already drawn in this job for this hashboard, before its serial was known, now belongs to the board.
    if (opts.jobId && kind === 'hashboard') {
      await tx.jobChipMap.updateMany({ where: { jobId: opts.jobId, slot, boardDeviceId: null }, data: { boardDeviceId: part.id, boardSerialNo: part.serialNo } });
    }
    lines.push(current ? `${SLOT_LABEL[slot]}: ${current.part.serialNo} replaced by ${part.serialNo}` : `${SLOT_LABEL[slot]}: ${part.serialNo}`);
  }
  return lines;
}

/** What is inside a miner now, slot by slot. */
export async function partsOf(tx: TenantTx, minerId: string) {
  const rows = await tx.devicePart.findMany({
    where: { parentId: minerId, removedAt: null },
    select: { slot: true, fittedAt: true, part: { select: { id: true, kind: true, model: true, serialNo: true } } },
  });
  return SLOTS.map((slot) => {
    const r = rows.find((x) => x.slot === slot);
    return { slot, label: SLOT_LABEL[slot], kind: SLOT_KIND[slot], part: r ? { ...r.part, fittedAt: r.fittedAt } : null };
  });
}
