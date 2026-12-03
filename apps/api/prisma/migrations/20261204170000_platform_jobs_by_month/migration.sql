-- Platform dashboard trend charts (2026-12-04): jobs received and passed QC per month across all companies.
-- Counts only, like platform_job_counts(): the platform owner still cannot read any job row. Times are stored in UTC.
CREATE FUNCTION platform_jobs_by_month(since timestamp)
RETURNS TABLE (month date, received bigint, completed bigint)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM set_config('app.job_counts', 'on', true);
  RETURN QUERY
    WITH r AS (
      SELECT date_trunc('month', j.received_at)::date AS m, count(*)::bigint AS n
      FROM jobs j WHERE j.received_at >= since GROUP BY 1
    ), q AS (
      SELECT date_trunc('month', j.qc_passed_at)::date AS m, count(*)::bigint AS n
      FROM jobs j WHERE j.qc_passed_at >= since GROUP BY 1
    )
    SELECT coalesce(r.m, q.m), coalesce(r.n, 0), coalesce(q.n, 0) FROM r FULL JOIN q ON q.m = r.m;
  PERFORM set_config('app.job_counts', '', true);
END $$;
ALTER FUNCTION platform_jobs_by_month(timestamp) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION platform_jobs_by_month(timestamp) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT EXECUTE ON FUNCTION platform_jobs_by_month(timestamp) TO bmerc_app;
  END IF;
END $$;
