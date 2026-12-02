import { workTypeOf } from './work-type.js';
import type { TenantTx } from '../prisma/tenant.js';

type Comp = { component: string; result: 'repaired' | 'replaced' };
type Part = { name: string; category: string | null };

/** A fake transaction holding what was recorded on one job. */
const job = (c: Comp[] = [], parts: Part[] = [], chipStatus: Array<Record<string, string>> = []) =>
  ({
    jobComponent: { findMany: vi.fn().mockResolvedValue(c) },
    jobPart: { findMany: vi.fn().mockResolvedValue(parts.map((part) => ({ part }))) },
    jobChipMap: { findMany: vi.fn().mockResolvedValue(chipStatus.map((s) => ({ chipStatus: s }))) },
  }) as unknown as TenantTx;

describe('work type from what was recorded on the job', () => {
  it('nothing repaired or replaced: inspection', async () => {
    expect((await workTypeOf(job(), 'j')).workType).toBe('inspection');
  });

  it('a replaced board, or a part that is not a chip: board repair', async () => {
    expect(await workTypeOf(job([{ component: 'Hashboard 2', result: 'replaced' }]), 'j')).toEqual({ workType: 'board_repair', reason: 'Hashboard 2 replaced' });
    expect((await workTypeOf(job([], [{ name: 'Fan 12038 12V', category: 'Fan' }]), 'j')).workType).toBe('board_repair');
  });

  it('chips replaced on a chip map, or chip parts: chip replacement, even with the board marked repaired', async () => {
    expect((await workTypeOf(job([], [], [{ 12: 'replaced', 30: 'bad' }]), 'j')).workType).toBe('chip_replacement');
    expect((await workTypeOf(job([{ component: 'Hashboard 1', result: 'repaired' }], [{ name: 'BM1398 ASIC', category: null }]), 'j')).workType).toBe('chip_replacement');
    expect((await workTypeOf(job([], [{ name: 'Spare', category: 'Chips' }]), 'j')).workType).toBe('chip_replacement');
  });

  it('chips marked bad but not replaced do not count as chip work', async () => {
    expect((await workTypeOf(job([], [], [{ 4: 'bad', 5: 'suspect' }]), 'j')).workType).toBe('inspection');
  });

  it('a board repaired with no chip work: board repair; chip work plus another part: board repair', async () => {
    expect((await workTypeOf(job([{ component: 'Control board', result: 'repaired' }]), 'j')).workType).toBe('board_repair');
    expect((await workTypeOf(job([], [{ name: 'BM1398', category: 'Chip' }, { name: 'PSU APW12', category: 'Power' }]), 'j')).workType).toBe('board_repair');
  });
});
