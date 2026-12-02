-- The API connects as bmerc_app. Default privileges did not reach the two tables made in 20261202130000 on the
-- hosted database, so grant them explicitly (same rights as every other table).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "crypto_wallets", "invoice_slips" TO bmerc_app;
  END IF;
END $$;
