import { accessoriesLine, AccessoriesBody, tidyAccessories } from './accessories.js';

describe('accessories', () => {
  it('adds up the same accessory typed twice, in any letter case', () => {
    expect(tidyAccessories([{ name: 'Power cord', qty: 1 }, { name: 'Box', qty: 1 }, { name: 'power cord', qty: 2 }])).toEqual([
      { name: 'Power cord', qty: 3 },
      { name: 'Box', qty: 1 },
    ]);
  });

  it('reads as one line for the job history', () => {
    expect(accessoriesLine([{ name: 'Box', qty: 1 }, { name: 'Power cord', qty: 2 }])).toBe('Box, Power cord × 2');
    expect(accessoriesLine([])).toBe('none');
  });

  it('needs a name and a whole quantity of at least 1', () => {
    expect(AccessoriesBody.safeParse([{ name: ' ', qty: 1 }]).success).toBe(false);
    expect(AccessoriesBody.safeParse([{ name: 'Box', qty: 0 }]).success).toBe(false);
    expect(AccessoriesBody.safeParse([{ name: 'Box', qty: 1.5 }]).success).toBe(false);
    expect(AccessoriesBody.parse([{ name: '  Box ', qty: 1 }])).toEqual([{ name: 'Box', qty: 1 }]);
  });
});
