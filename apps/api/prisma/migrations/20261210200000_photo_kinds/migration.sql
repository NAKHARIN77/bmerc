-- Two more kinds of repair photo (owner's decision 2026-12-10), both for the shop's own records:
-- received = the device as it arrived (dents, missing covers), packed = the box before it goes back.
ALTER TABLE "job_photos" DROP CONSTRAINT "job_photos_kind_check";
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_kind_check" CHECK ("kind" IN ('received', 'damage', 'in_progress', 'repaired', 'packed'));
