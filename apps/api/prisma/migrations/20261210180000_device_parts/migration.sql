-- Parts inside a whole miner (owner's feedback 2026-12-09, items 3 and 4). A miner is an assembly: three
-- hashboards, a control board and a PSU, each with its own serial number. Each part is a device of its own kind,
-- so a board sent in alone later finds the miner it was in. A row says "this part was in this miner, in this slot,
-- from fitted_at until removed_at"; removed_at is null while it is still inside. Rows are never deleted, so a
-- board moved to another machine keeps its past.

CREATE TABLE "device_parts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "parent_id" UUID NOT NULL,     -- the whole miner
    "part_id" UUID NOT NULL,       -- the hashboard, control board or PSU
    "slot" TEXT NOT NULL,          -- hb1, hb2, hb3, ctrl, psu
    "job_id" UUID,                 -- the job it was recorded in, if any
    "fitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMP(3),
    "created_by_id" UUID,

    CONSTRAINT "device_parts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "device_parts_company_id_parent_id_idx" ON "device_parts"("company_id", "parent_id");
CREATE INDEX "device_parts_company_id_part_id_idx" ON "device_parts"("company_id", "part_id");
-- A part is in one machine at a time, and a slot holds one part at a time.
CREATE UNIQUE INDEX "device_parts_one_home" ON "device_parts"("part_id") WHERE "removed_at" IS NULL;
CREATE UNIQUE INDEX "device_parts_one_per_slot" ON "device_parts"("parent_id", "slot") WHERE "removed_at" IS NULL;
ALTER TABLE "device_parts" ADD CONSTRAINT "device_parts_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "device_parts" ADD CONSTRAINT "device_parts_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "device_parts" ADD CONSTRAINT "device_parts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "device_parts" ADD CONSTRAINT "device_parts_slot_check" CHECK ("slot" IN ('hb1', 'hb2', 'hb3', 'ctrl', 'psu'));

-- One company's devices, like the devices table. No platform_read: the platform owner never sees repair work.
ALTER TABLE "device_parts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_parts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "device_parts"
  USING (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "device_parts" TO bmerc_app;
  END IF;
END $$;
