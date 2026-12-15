-- Join-code expiry (D02, approved by the project owner on 8 December 2026).
-- Every classroom's current join code stops working at join_code_expires_at.
-- Issuing or rotating a code sets it; rotation replaces join_code_hash, so
-- the previous code stops working at once.

-- AlterTable: add as nullable first so existing development rows can be
-- backfilled, then require it. No default: the application always supplies
-- the expiry from the validity period the teacher chose (default 120 min).
ALTER TABLE "classroom_sessions" ADD COLUMN "join_code_expires_at" TIMESTAMPTZ(6);

-- Backfill: give existing rows the default 120-minute validity from creation.
UPDATE "classroom_sessions"
SET "join_code_expires_at" = "created_at" + INTERVAL '120 minutes'
WHERE "join_code_expires_at" IS NULL;

ALTER TABLE "classroom_sessions" ALTER COLUMN "join_code_expires_at" SET NOT NULL;
