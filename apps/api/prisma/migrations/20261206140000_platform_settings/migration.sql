-- Platform settings (2026-12-06): one row, id 'main'. First use: the owner's social links in the landing page footer.
-- Read through the API only, like bank_accounts (no row-level security).
CREATE TABLE "platform_settings" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "social_links" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

-- The API connects as bmerc_app; new tables on the hosted database do not get its rights by default.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "platform_settings" TO bmerc_app;
  END IF;
END $$;
