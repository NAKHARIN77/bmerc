-- Shipments (owner's feedback 2026-12-09, items 1 and 5). Each time finished items go back to the customer the
-- shop records how: the carrier, the tracking number, the address it went to, how many boxes and who sent it.
-- A job points to the shipment it left in. An item that comes back again (a new job) leaves in a new shipment,
-- so a device's shipping history is the shipments of its jobs.

CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "carrier" TEXT,          -- dhl, fedex, ups, thailand_post, pickup, other; null on returns made before this table
    "tracking_no" TEXT,
    "address" TEXT,          -- the delivery address as it was on the day, one line per row
    "boxes" INTEGER,
    "note" TEXT,
    "shipped_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "shipments_company_id_order_id_idx" ON "shipments"("company_id", "order_id");
CREATE INDEX "shipments_company_id_tracking_no_idx" ON "shipments"("company_id", "tracking_no");
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "repair_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "jobs" ADD COLUMN "shipment_id" UUID;
CREATE INDEX "jobs_shipment_id_idx" ON "jobs"("shipment_id");
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Items already sent back: one shipment per order and return time (the same grouping the delivery note used),
-- with no carrier or tracking number, since none was recorded.
INSERT INTO "shipments" ("id", "company_id", "order_id", "shipped_at", "created_at", "updated_at")
SELECT gen_random_uuid(), "company_id", "order_id", "dispatched_at", "dispatched_at", "dispatched_at"
FROM "jobs"
WHERE "status" = 'dispatched' AND "dispatched_at" IS NOT NULL
GROUP BY "company_id", "order_id", "dispatched_at";

UPDATE "jobs" j SET "shipment_id" = s."id"
FROM "shipments" s
WHERE j."status" = 'dispatched' AND s."order_id" = j."order_id" AND s."shipped_at" = j."dispatched_at";

-- Shipments belong to one company, like the orders. No platform_read: the platform owner never sees repair work.
ALTER TABLE "shipments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shipments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shipments"
  USING (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "shipments" TO bmerc_app;
  END IF;
END $$;
