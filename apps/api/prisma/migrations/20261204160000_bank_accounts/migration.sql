-- Wire transfer by hand (2026-12-04): the bank account companies may wire plan payments to. Their transfer slips
-- go in invoice_slips (coin = 'WIRE'). Read through the API only, like crypto_wallets (no row-level security).
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "account_name" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "swift" TEXT NOT NULL,
    "bank_address" TEXT,
    "note" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

-- The API connects as bmerc_app; new tables on the hosted database do not get its rights by default.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "bank_accounts" TO bmerc_app;
  END IF;
END $$;
