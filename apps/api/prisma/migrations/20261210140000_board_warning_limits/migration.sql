-- Board repair history (owner's request 2026-12-10): a hashboard repaired many times, or with many chips replaced,
-- may not be worth repairing again. Each company sets when the warning shows. Defaults: 3 repairs or 30 chips.
ALTER TABLE "companies" ADD COLUMN "board_warn_repairs" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "companies" ADD COLUMN "board_warn_chips" INTEGER NOT NULL DEFAULT 30;
