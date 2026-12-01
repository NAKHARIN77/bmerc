-- CreateTable
CREATE TABLE "job_chip_maps" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "board_serial_no" TEXT,
    "taas_design_id" UUID NOT NULL,
    "design_version" INTEGER NOT NULL,
    "design_name" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "chip_status" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_chip_maps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_chip_maps_job_id_idx" ON "job_chip_maps"("job_id");

-- CreateIndex
CREATE INDEX "job_chip_maps_company_id_board_serial_no_idx" ON "job_chip_maps"("company_id", "board_serial_no");

-- AddForeignKey
ALTER TABLE "job_chip_maps" ADD CONSTRAINT "job_chip_maps_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Chip maps belong to one company, like the job they are on. No platform_read.
ALTER TABLE "job_chip_maps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_chip_maps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job_chip_maps"
  USING (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid);
