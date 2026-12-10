import type { TenantTx } from '../prisma/tenant.js';
import { conflict } from '../common/http.js';
import { moveStock } from '../stock/ledger.js';
import { isChip } from '../jobs/work-type.js';
import { chipsIn } from '../devices/part-history.js';

// Chips replaced on a chip map come out of stock straight away (owner's request 2026-12-11): no part request. Each map
// names the spare chip it uses (chip_part_id); its job_parts row (chip_map_id) always holds as many of that chip as
// the map has marked replaced, taken from the job site's stock. Clearing a chip or deleting the map puts it back.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The spare chip for a board: a chip part, still in the catalog, whose name or SKU has the chip model as a whole word
 * (BM1398 → "Hash chip BM1398"). The chip is the one the TAAS board design names (owner's decision 2026-12-11); the
 * miner model's chip is used only for a design that names none. One listed for the miner model wins. No match: the
 * map takes nothing from stock until the technician picks a chip on it.
 */
export async function chipPartFor(tx: TenantTx, board: { designChip?: string | null; minerModelId?: string | null }) {
  const minerModelId = board.minerModelId ?? null;
  const model = board.designChip?.trim().toUpperCase() || (minerModelId ? (await tx.minerModel.findUnique({ where: { id: minerModelId }, select: { chipModel: true } }))?.chipModel?.trim().toUpperCase() : null);
  if (model) {
    const word = new RegExp(`(^|[^A-Z0-9])${escape(model)}([^A-Z0-9]|$)`, 'i');
    const parts = (
      await tx.part.findMany({
        where: { isActive: true, OR: [{ name: { contains: model, mode: 'insensitive' } }, { sku: { contains: model, mode: 'insensitive' } }] },
        select: { id: true, name: true, sku: true, category: true, modelIds: true },
        orderBy: { sku: 'asc' },
      })
    ).filter((p) => isChip(p) && (word.test(p.name) || word.test(p.sku)));
    const rank = (p: { modelIds: string[] }) => (minerModelId && p.modelIds.includes(minerModelId) ? 0 : p.modelIds.length === 0 ? 1 : 2);
    const best = parts.sort((a, b) => rank(a) - rank(b))[0];
    if (best) return best.id;
  }
  return null;
}

export interface ChipMapStock {
  id: string;
  label: string;
  chipPartId: string | null;
  chipStatus: unknown;
}

/**
 * Make the stock match the map: as many of its chip on the job as chips marked replaced (none when it names no chip).
 * Returns what moved, for the job history ("Hash chip BM1398: 2 taken from stock"). Refuses, changing nothing, when
 * the site has too few left.
 */
export async function syncChipStock(tx: TenantTx, actor: { companyId: string; id: string }, job: { id: string; number: string; siteId: string }, map: ChipMapStock) {
  const want = map.chipPartId ? chipsIn(map.chipStatus, 'replaced').length : 0;
  const rows = await tx.jobPart.findMany({ where: { chipMapId: map.id }, select: { id: true, partId: true, qty: true, part: { select: { name: true } } }, orderBy: { id: 'asc' } });
  const lines: string[] = [];
  const base = { companyId: actor.companyId, siteId: job.siteId, jobId: job.id, actorId: actor.id };

  // Another chip than the one the map names now (or none): all of it goes back.
  for (const r of rows.filter((r) => r.partId !== map.chipPartId)) {
    await moveStock(tx, { ...base, partId: r.partId, type: 'in', delta: r.qty, reason: `Chips returned from ${job.number} · ${map.label}` });
    await tx.jobPart.delete({ where: { id: r.id } });
    lines.push(`${r.part.name}: ${r.qty} returned to stock`);
  }
  if (!map.chipPartId) return lines;

  const [row, ...extra] = rows.filter((r) => r.partId === map.chipPartId);
  for (const r of extra) {
    // Only one row per map is ever made; fold any other into the first.
    await tx.jobPart.delete({ where: { id: r.id } });
    if (row) await tx.jobPart.update({ where: { id: row.id }, data: { qty: { increment: r.qty } } });
  }
  const have = (row?.qty ?? 0) + extra.reduce((n, r) => n + r.qty, 0);
  const diff = want - have;
  if (diff === 0) return lines;

  const part = await tx.part.findUniqueOrThrow({ where: { id: map.chipPartId }, select: { name: true } });
  let moved;
  try {
    moved = await moveStock(tx, {
      ...base, partId: map.chipPartId, type: diff > 0 ? 'out' : 'in', delta: -diff,
      reason: diff > 0 ? `Chips replaced on ${job.number} · ${map.label}` : `Chips returned from ${job.number} · ${map.label}`,
    });
  } catch (e) {
    const d = (e as { getResponse?: () => { code?: string; details?: { available?: number } } }).getResponse?.();
    if (d?.code !== 'STOCK_INSUFFICIENT') throw e;
    const left = d.details?.available ?? 0;
    throw conflict('CHIP_STOCK_INSUFFICIENT', `Only ${left} ${part.name} left at this site, ${diff} more needed. Ask the stock keeper to stock them in, or pick another chip`, {
      available: left, requested: diff, partId: map.chipPartId,
    });
  }
  if (want === 0 && row) await tx.jobPart.delete({ where: { id: row.id } });
  else if (row) await tx.jobPart.update({ where: { id: row.id }, data: { qty: want, movementId: moved.movementId } });
  else await tx.jobPart.create({ data: { companyId: actor.companyId, jobId: job.id, partId: map.chipPartId, qty: want, movementId: moved.movementId, chipMapId: map.id } });
  lines.push(diff > 0 ? `${part.name}: ${diff} taken from stock (${moved.after} left)` : `${part.name}: ${-diff} returned to stock`);
  return lines;
}
