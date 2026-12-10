import { z } from 'zod';

// How finished items go back to the customer (owner's feedback 2026-12-09, items 1 and 5).
// The web app keeps the same list in @bmerc/shared; the API does not import that package.

export const CARRIERS = ['dhl', 'fedex', 'ups', 'thailand_post', 'pickup', 'other'] as const;
export type Carrier = (typeof CARRIERS)[number];

export const CARRIER_LABEL: Record<Carrier, string> = {
  dhl: 'DHL',
  fedex: 'FedEx',
  ups: 'UPS',
  thailand_post: 'Thailand Post',
  pickup: 'Picked up by the customer',
  other: 'Other',
};

const TRACK_URL: Partial<Record<Carrier, string>> = {
  dhl: 'https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=',
  fedex: 'https://www.fedex.com/fedextrack/?trknbr=',
  ups: 'https://www.ups.com/track?tracknum=',
  thailand_post: 'https://track.thailandpost.co.th/?trackNumber=',
};

/** The carrier's own tracking page for this parcel, or null when the carrier has none we know. */
export function carrierTrackUrl(carrier: string | null, trackingNo: string | null): string | null {
  const base = carrier ? TRACK_URL[carrier as Carrier] : undefined;
  return base && trackingNo ? base + encodeURIComponent(trackingNo) : null;
}

export function carrierLabel(carrier: string | null): string | null {
  return carrier ? (CARRIER_LABEL[carrier as Carrier] ?? carrier) : null;
}

/** What the shop types when it sends items back. Everything can be filled in later, when the courier gives the number. */
export const ShipmentFields = z.object({
  carrier: z.enum(CARRIERS).nullable().optional(),
  trackingNo: z.string().trim().max(60).regex(/^[A-Za-z0-9 -]*$/, 'Use letters, numbers, spaces and dashes only').nullable().optional(),
  boxes: z.number().int().min(1).max(999).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type ShipmentFields = z.infer<typeof ShipmentFields>;

type Address = { addressLine1: string | null; addressLine2: string | null; city: string | null; province: string | null; postalCode: string | null; country: string | null };

/** The customer's shipping address as lines, the way it was on the day it was sent. Null when none is set. */
export function addressText(a: Address): string | null {
  const cityLine = [a.city, a.province, a.postalCode].filter(Boolean).join(', ');
  const hasStreet = !!(a.addressLine1 || a.addressLine2 || cityLine);
  const lines = [a.addressLine1, a.addressLine2, cityLine, hasStreet ? a.country : null].filter((l): l is string => !!l);
  return lines.length ? lines.join('\n') : null;
}

/** Empty strings become null, so a cleared field clears the value. */
export function cleanShipment(f: ShipmentFields) {
  const out: { carrier?: string | null; trackingNo?: string | null; boxes?: number | null; note?: string | null } = {};
  if (f.carrier !== undefined) out.carrier = f.carrier;
  if (f.trackingNo !== undefined) out.trackingNo = f.trackingNo ? f.trackingNo.replace(/\s+/g, '').toUpperCase() : null;
  if (f.boxes !== undefined) out.boxes = f.boxes;
  if (f.note !== undefined) out.note = f.note || null;
  return out;
}
