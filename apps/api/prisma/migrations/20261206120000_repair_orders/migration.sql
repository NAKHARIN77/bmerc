-- Repair orders (2026-12-06). A customer sends several items at one time: the order holds them, each item stays
-- a job (one device, its own technician, QC and QR label), and the repair invoice moves from the job to the order.
-- Every job that already exists becomes an order with one item, so nothing is lost and old invoices keep their numbers.

CREATE TABLE "repair_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "note" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repair_orders_pkey" PRIMARY KEY ("id")
);

-- One order per existing job. The order takes the job's id, so the link needs no lookup table.
-- Numbers run per company and year in the order the jobs were received.
INSERT INTO "repair_orders" ("id", "company_id", "number", "customer_id", "site_id", "received_at", "created_at", "updated_at")
SELECT j."id", j."company_id",
       'RO-' || to_char(j."received_at", 'YYYY') || '-' ||
         lpad((row_number() OVER (PARTITION BY j."company_id", to_char(j."received_at", 'YYYY') ORDER BY j."received_at", j."number"))::text, 4, '0'),
       j."customer_id", j."site_id", j."received_at", j."created_at", j."updated_at"
FROM "jobs" j;

-- The next order number carries on after the ones just made.
INSERT INTO "counters" ("company_id", "key", "value")
SELECT "company_id", 'order:' || to_char("received_at", 'YYYY'), count(*)
FROM "repair_orders"
GROUP BY 1, 2
ON CONFLICT ("company_id", "key") DO UPDATE SET "value" = GREATEST("counters"."value", EXCLUDED."value");

CREATE UNIQUE INDEX "repair_orders_company_id_number_key" ON "repair_orders"("company_id", "number");
CREATE INDEX "repair_orders_company_id_customer_id_idx" ON "repair_orders"("company_id", "customer_id");
CREATE INDEX "repair_orders_company_id_site_id_idx" ON "repair_orders"("company_id", "site_id");
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Jobs: every job is an item in an order.
ALTER TABLE "jobs" ADD COLUMN "order_id" UUID;
UPDATE "jobs" SET "order_id" = "id";
ALTER TABLE "jobs" ALTER COLUMN "order_id" SET NOT NULL;
CREATE INDEX "jobs_order_id_idx" ON "jobs"("order_id");
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "repair_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invoice lines say which item they bill (null = a charge for the whole order).
ALTER TABLE "job_invoice_lines" ADD COLUMN "job_id" UUID;
UPDATE "job_invoice_lines" l SET "job_id" = i."job_id" FROM "job_invoices" i WHERE i."id" = l."invoice_id";
ALTER TABLE "job_invoice_lines" ADD CONSTRAINT "job_invoice_lines_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Invoices belong to the order. At most one invoice per order that is not void.
ALTER TABLE "job_invoices" ADD COLUMN "order_id" UUID;
UPDATE "job_invoices" SET "order_id" = "job_id";
ALTER TABLE "job_invoices" ALTER COLUMN "order_id" SET NOT NULL;
DROP INDEX "job_invoices_one_live_per_job";
ALTER TABLE "job_invoices" DROP CONSTRAINT "job_invoices_job_id_fkey";
ALTER TABLE "job_invoices" DROP COLUMN "job_id";
CREATE INDEX "job_invoices_order_id_idx" ON "job_invoices"("order_id");
CREATE UNIQUE INDEX "job_invoices_one_live_per_order" ON "job_invoices"("order_id") WHERE "status" <> 'void';
ALTER TABLE "job_invoices" ADD CONSTRAINT "job_invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "repair_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Orders belong to one company, like the jobs in them. No platform_read: the platform owner never sees repair work.
ALTER TABLE "repair_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "repair_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "repair_orders"
  USING (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- The API connects as bmerc_app; new tables on the hosted database do not get its rights by default.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "repair_orders" TO bmerc_app;
  END IF;
END $$;
