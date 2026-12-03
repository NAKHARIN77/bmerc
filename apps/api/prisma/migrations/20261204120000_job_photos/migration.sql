-- Repair photos on a job (2026-12-04). The picture is in object storage; the row says which job and what it shows.
CREATE TABLE "job_photos" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "component" TEXT,
    "caption" TEXT,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_photos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "job_photos_kind_check" CHECK ("kind" IN ('damage', 'in_progress', 'repaired'))
);

CREATE INDEX "job_photos_job_id_idx" ON "job_photos"("job_id");

ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Photos belong to one company, like the job they are on. No platform_read: the platform owner never sees them.
ALTER TABLE "job_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job_photos"
  USING (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::uuid);

-- The API connects as bmerc_app; new tables on the hosted database do not get its rights by default.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "job_photos" TO bmerc_app;
  END IF;
END $$;
