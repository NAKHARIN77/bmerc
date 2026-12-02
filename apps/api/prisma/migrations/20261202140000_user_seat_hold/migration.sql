-- A deactivated user keeps their plan seat for 30 days (stops switching people on and off to get around the user limit).
ALTER TABLE "users" ADD COLUMN "deactivated_at" TIMESTAMP(3);
