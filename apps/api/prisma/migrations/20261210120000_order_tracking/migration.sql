-- Customer tracking links (owner's feedback 2026-12-09, item 7). Customers never log in: each repair order gets
-- one secret link, emailed to the customer, that shows how far each item is. The same link is used in every email.
--
-- No row-level security on purpose, like user_tokens: the public tracking page looks the token up before it knows
-- the company. The API then reads the order under that company's RLS context. The API only ever queries this
-- table by token or by an order id it has already read under RLS.

CREATE TABLE "order_tracking" (
    "order_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_tracking_pkey" PRIMARY KEY ("order_id")
);

CREATE UNIQUE INDEX "order_tracking_token_key" ON "order_tracking"("token");
ALTER TABLE "order_tracking" ADD CONSTRAINT "order_tracking_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "repair_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_tracking" ADD CONSTRAINT "order_tracking_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bmerc_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "order_tracking" TO bmerc_app;
  END IF;
END $$;
