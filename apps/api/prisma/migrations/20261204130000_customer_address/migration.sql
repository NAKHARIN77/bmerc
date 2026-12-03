-- Customer shipping address, for sending repaired devices back (2026-12-04). New nullable columns only:
-- existing rows and existing grants are unaffected.
ALTER TABLE "customers" ADD COLUMN "address_line1" TEXT;
ALTER TABLE "customers" ADD COLUMN "address_line2" TEXT;
ALTER TABLE "customers" ADD COLUMN "city" TEXT;
ALTER TABLE "customers" ADD COLUMN "province" TEXT;
ALTER TABLE "customers" ADD COLUMN "postal_code" TEXT;
