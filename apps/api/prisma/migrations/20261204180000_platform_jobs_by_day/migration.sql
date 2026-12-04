-- Platform Reports (2026-12-04): jobs received and passed QC per day across all companies, for any date range.
-- Counts only, like platform_job_counts(): the platform owner still cannot read any job row. Times are stored in UTC.
CREATE FUNCTION platform_jobs_by_day(since timestamp, until timestamp)
RETURNS TABLE (day date, received bigint, completed bigint)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM set_config('app.job_counts', 'on', true);
  RETURN QUERY
    WITH r AS (
      SELECT j.received_at::date AS d, count(*)::bigint AS n
      FROM jobs j WHERE j.received_at >= since AND j.received_at < until GROUP BY 1
    ), q AS (
      SELECT j.qc_passed_at::date AS d, count(*)::bigint AS n
      FROM jobs j WHERE j.qc_passed_at >= since AND j.qc_passed_at < until GROUP BY 1
    )
    SELECT coalesce(r.d, q.d), coalesce(r.n, 0), coalesce(q.n, 0) FROM r FULL JOIN q ON q.d = r.d;
  PERFORM set_config('app.job_counts', '', true);
END $$;
ALTER FUNCTION platform_jobs_by_day(timestamp, timestamp) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION platform_jobs_by_day(timestamp, timestamp) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT EXECUTE ON FUNCTION platform_jobs_by_day(timestamp, timestamp) TO bmerc_app;
  END IF;
END $$;
