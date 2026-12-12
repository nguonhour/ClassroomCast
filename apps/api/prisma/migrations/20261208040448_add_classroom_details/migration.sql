-- Classroom details, network scope and restriction profile (D30, approved by
-- the project owner on 8 December 2026; tasks T84, T85, T86). Fields come
-- from the create-class screen (UI04) and CR-01 item 6.

-- A class's scope cannot be guessed for existing rows, so stop with a clear
-- message instead of inventing one. No classroom rows exist yet outside
-- tests, which clean up after themselves.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "classroom_sessions") THEN
    RAISE EXCEPTION 'classroom_sessions has rows: assign each a scope before applying this migration, or reset the development database';
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "classroom_sessions"
  ADD COLUMN "title" VARCHAR(200) NOT NULL,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "capacity" INTEGER NOT NULL,
  ADD COLUMN "scope_id" UUID NOT NULL,
  ADD COLUMN "policy_profile_id" UUID;

-- AddForeignKey
ALTER TABLE "classroom_sessions" ADD CONSTRAINT "classroom_session_scope_fk" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "classroom_sessions" ADD CONSTRAINT "classroom_session_policy_profile_fk" FOREIGN KEY ("policy_profile_id") REFERENCES "policy_profiles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Constraints Prisma cannot express ─────────────────────────────────────
-- Prisma does not track these. Review every later generated migration so it
-- does not drop them.

ALTER TABLE "classroom_sessions"
  ADD CONSTRAINT "classroom_title_not_blank_ck" CHECK (btrim("title") <> ''),
  ADD CONSTRAINT "classroom_capacity_ck" CHECK ("capacity" BETWEEN 1 AND 150);

-- MVP-D07: one active class per portable scope. ENDING still holds the scope
-- until the class has closed and the network is restored.
-- TODO(D27): the classroom state vocabulary is a candidate set; update this
-- predicate if it changes.
CREATE UNIQUE INDEX "classroom_session_one_active_per_scope_uq"
  ON "classroom_sessions" ("scope_id")
  WHERE "classroom_state" IN ('CREATED', 'OPEN', 'ENDING');
