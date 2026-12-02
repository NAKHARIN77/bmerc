-- A job can get a new repair invoice after its invoice was voided. The voided one stays on record.
-- At most one invoice per job that is not void.
DROP INDEX "job_invoices_job_id_key";
CREATE UNIQUE INDEX "job_invoices_one_live_per_job" ON "job_invoices"("job_id") WHERE "status" <> 'void';
