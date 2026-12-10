-- Chips replaced on a chip map come out of stock straight away (owner's request 2026-12-11), with no part request.
-- chip_part_id: the spare chip (parts row) the map takes from the job site's stock. Picked from the board's ASIC
--   model when the map is made; the technician can change it. Maps made before this stay empty: nothing is taken
--   for them unless someone picks a chip, so chips already given through part requests are not taken twice.
-- job_parts.chip_map_id: the chips a map took, one row per map, its qty kept equal to the chips marked replaced.

ALTER TABLE "job_chip_maps" ADD COLUMN "chip_part_id" UUID;
ALTER TABLE "job_chip_maps" ADD CONSTRAINT "job_chip_maps_chip_part_id_fkey"
  FOREIGN KEY ("chip_part_id") REFERENCES "parts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "job_parts" ADD COLUMN "chip_map_id" UUID;
ALTER TABLE "job_parts" ADD CONSTRAINT "job_parts_chip_map_id_fkey"
  FOREIGN KEY ("chip_map_id") REFERENCES "job_chip_maps"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "job_parts_chip_map_id_idx" ON "job_parts"("chip_map_id");
