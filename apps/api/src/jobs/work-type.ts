import type { WorkType } from '../generated/prisma/enums.js';
import type { TenantTx } from '../prisma/tenant.js';

/**
 * The kind of work a job was, decided from what was recorded on it (owner's decision 2026-12-02): nobody picks it,
 * so a company cannot pick a cheaper kind to save credits. Checked again when the job passes QC.
 *  - Board repair: a board recorded as Replaced, a part used that is not a chip (fan, PSU, control board…), or a
 *    board recorded as Repaired with no chip work to explain it.
 *  - Chip replacement: chips marked replaced on a chip map, or chip parts used (and nothing above).
 *  - Inspection: nothing repaired or replaced, only tests.
 */
export interface WorkEvidence {
  workType: WorkType;
  /** Why, in a few words, for the job page ("Hashboard 2 replaced", "Chips replaced on the chip map"). */
  reason: string;
}

/** A spare chip: "chip" in its name or category, or an ASIC chip number such as BM1398. */
export const isChip = (p: { name: string; category: string | null }) => /chip/i.test(p.category ?? '') || /chip/i.test(p.name) || /\bBM\d{4}/i.test(p.name);

export async function workTypeOf(tx: TenantTx, jobId: string): Promise<WorkEvidence> {
  const [components, parts, maps] = await Promise.all([
    tx.jobComponent.findMany({ where: { jobId, result: { in: ['repaired', 'replaced'] } }, select: { component: true, result: true } }),
    tx.jobPart.findMany({ where: { jobId }, select: { part: { select: { name: true, category: true } } } }),
    tx.jobChipMap.findMany({ where: { jobId }, select: { chipStatus: true } }),
  ]);
  const replaced = components.find((c) => c.result === 'replaced');
  if (replaced) return { workType: 'board_repair', reason: `${replaced.component} replaced` };
  const otherPart = parts.find((p) => !isChip(p.part));
  if (otherPart) return { workType: 'board_repair', reason: `Part used: ${otherPart.part.name}` };

  const chipPart = parts.find((p) => isChip(p.part));
  const mapChips = maps.some((m) => Object.values((m.chipStatus ?? {}) as Record<string, unknown>).includes('replaced'));
  if (chipPart || mapChips) return { workType: 'chip_replacement', reason: mapChips ? 'Chips replaced on the chip map' : `Chips used: ${chipPart!.part.name}` };

  const repaired = components[0];
  if (repaired) return { workType: 'board_repair', reason: `${repaired.component} repaired` };
  return { workType: 'inspection', reason: 'No repair or replacement recorded' };
}
