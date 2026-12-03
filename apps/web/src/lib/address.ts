import type { ShippingAddress } from "./types";

/** The address as lines for a parcel label, skipping empty parts. Empty array when nothing is set. */
export function addressLines(a: ShippingAddress): string[] {
  const cityLine = [a.city, a.province, a.postalCode].filter(Boolean).join(", ");
  const hasStreet = !!(a.addressLine1 || a.addressLine2 || cityLine);
  return [a.addressLine1, a.addressLine2, cityLine, hasStreet ? a.country : null].filter((l): l is string => !!l);
}
