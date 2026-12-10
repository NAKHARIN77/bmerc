-- Accessories received with an item (owner's request 2026-12-11): the box, power cord, cables and anything else the
-- customer sent along with the device, so the shop knows what to send back with it.
-- A list of { "name": "Power cord", "qty": 2 }; empty when nothing came with the device.

ALTER TABLE "jobs" ADD COLUMN "accessories" JSONB NOT NULL DEFAULT '[]';
