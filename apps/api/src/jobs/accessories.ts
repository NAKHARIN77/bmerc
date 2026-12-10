import { z } from 'zod';

// Accessories received with an item (owner's request 2026-12-11): the box, power cord, cables and anything else the
// customer sent along with the device. Typed at intake, corrected on the job until it is returned, printed on the
// work order and the delivery note so everything goes back with the device.

export const MAX_ACCESSORIES = 20;

export const AccessoriesBody = z
  .array(z.object({ name: z.string().trim().min(1, 'Name the accessory').max(80), qty: z.number().int().min(1).max(999) }))
  .max(MAX_ACCESSORIES, `At most ${MAX_ACCESSORIES} kinds of accessory per item`);

export type Accessory = z.infer<typeof AccessoriesBody>[number];

/** Same name (any letter case) once, with the quantities added up; in the order first typed. */
export function tidyAccessories(list: Accessory[]): Accessory[] {
  const out = new Map<string, Accessory>();
  for (const a of list) {
    const key = a.name.toLowerCase();
    const had = out.get(key);
    if (had) had.qty = Math.min(999, had.qty + a.qty);
    else out.set(key, { name: a.name, qty: a.qty });
  }
  return [...out.values()];
}

/** "Box, Power cord × 2" for the job history. */
export const accessoriesLine = (list: Accessory[]) => (list.length ? list.map((a) => (a.qty > 1 ? `${a.name} × ${a.qty}` : a.name)).join(', ') : 'none');
