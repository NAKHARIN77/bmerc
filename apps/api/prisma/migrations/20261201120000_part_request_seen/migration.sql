-- When the person who asked saw the answer to their part request (2026-12-01).
-- Null on a decided request = the requester still has an unread "Given" / "Rejected" notice.
ALTER TABLE "part_requests" ADD COLUMN "seen_at" TIMESTAMP(3);

-- Requests already decided before this change count as seen, so nobody gets a pile of old notices.
UPDATE "part_requests" SET "seen_at" = "decided_at" WHERE "status" <> 'pending';

CREATE INDEX "part_requests_requested_by_id_seen_at_idx" ON "part_requests"("requested_by_id", "seen_at");
