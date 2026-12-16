-- One tracking link per customer (owner's request 2026-12-16): the page shows every open order of the customer and
-- those sent back in the last 90 days. Bills stay one per order. Emails now carry this link; order links already
-- sent (order_tracking) keep working until the link is renewed.
--
-- No row-level security on purpose, like order_tracking: the public page looks the token up before it knows the
-- company, then reads the orders under that company's RLS context. The API only queries this table by token or by
-- a customer id it has already read under RLS.

CREATE TABLE "customer_tracking" (
    "customer_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_tracking_pkey" PRIMARY KEY ("customer_id")
);

CREATE UNIQUE INDEX "customer_tracking_token_key" ON "customer_tracking"("token");
ALTER TABLE "customer_tracking" ADD CONSTRAINT "customer_tracking_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_tracking" ADD CONSTRAINT "customer_tracking_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "customer_tracking" TO bmerc_app;
  END IF;
END $$;
