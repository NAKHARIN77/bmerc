-- Chip maps belong to a board, not to a typed serial (owner's request 2026-12-11). A chip map points to the board's
-- own device row, so its repair history follows that board whether it came in inside a miner or on its own, and the
-- technician picks the board from the miner's Parts inside instead of typing its serial again.
--   board_device_id: the hashboard (devices row) the map was drawn for. board_serial_no stays as the serial on the day.
--   slot: which hashboard of the miner it was (hb1, hb2, hb3) when the job is on a whole miner.

ALTER TABLE "job_chip_maps" ADD COLUMN "board_device_id" UUID;
ALTER TABLE "job_chip_maps" ADD COLUMN "slot" TEXT;
ALTER TABLE "job_chip_maps" ADD CONSTRAINT "job_chip_maps_slot_check" CHECK ("slot" IN ('hb1', 'hb2', 'hb3'));
ALTER TABLE "job_chip_maps" ADD CONSTRAINT "job_chip_maps_board_device_id_fkey" FOREIGN KEY ("board_device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "job_chip_maps_company_id_board_device_id_idx" ON "job_chip_maps"("company_id", "board_device_id");

-- Every board serial typed on a chip map so far becomes a board of its own (if it is not one yet), so it can be
-- looked up like any other part. The customer is the one whose job the map was drawn in.
INSERT INTO "devices" ("id", "company_id", "customer_id", "kind", "model", "serial_no", "created_at")
SELECT DISTINCT ON (m."company_id", lower(btrim(m."board_serial_no")))
       gen_random_uuid(), m."company_id", j."customer_id", 'hashboard'::"DeviceKind",
       CASE WHEN d."kind" = 'hashboard' THEN d."model" ELSE d."model" || ' hashboard' END,
       btrim(m."board_serial_no"), m."created_at"
FROM "job_chip_maps" m
JOIN "jobs" j ON j."id" = m."job_id"
JOIN "devices" d ON d."id" = j."device_id"
WHERE m."board_serial_no" IS NOT NULL AND btrim(m."board_serial_no") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "devices" x
    WHERE x."company_id" = m."company_id" AND x."kind" = 'hashboard' AND lower(x."serial_no") = lower(btrim(m."board_serial_no"))
  )
ORDER BY m."company_id", lower(btrim(m."board_serial_no")), m."created_at"
ON CONFLICT DO NOTHING;

-- Link each map to its board (the oldest row when the same serial was typed in different letter case).
UPDATE "job_chip_maps" m SET "board_device_id" = (
  SELECT x."id" FROM "devices" x
  WHERE x."company_id" = m."company_id" AND x."kind" = 'hashboard' AND lower(x."serial_no") = lower(btrim(m."board_serial_no"))
  ORDER BY x."created_at" LIMIT 1
)
WHERE m."board_serial_no" IS NOT NULL AND btrim(m."board_serial_no") <> '';

-- A map drawn on a job for a single hashboard is for that board.
UPDATE "job_chip_maps" m SET "board_device_id" = d."id", "board_serial_no" = d."serial_no"
FROM "jobs" j JOIN "devices" d ON d."id" = j."device_id"
WHERE j."id" = m."job_id" AND d."kind" = 'hashboard' AND m."board_device_id" IS NULL;

-- On a whole miner: the slot the board was in, from Parts inside.
UPDATE "job_chip_maps" m SET "slot" = p."slot"
FROM "jobs" j, "device_parts" p
WHERE j."id" = m."job_id" AND p."parent_id" = j."device_id" AND p."part_id" = m."board_device_id"
  AND p."slot" IN ('hb1', 'hb2', 'hb3');
