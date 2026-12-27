-- Application settings (T16.104) and the shape of policy rules (T16.55,
-- T16.56). D33 and D34, approved on 27 December 2026; see
-- docs/project-management/decision-log.md.
-- Additive only: no existing row changes.

-- CreateTable
CREATE TABLE "system_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "default_capacity" INTEGER NOT NULL DEFAULT 60,
    "default_admission_mode" TEXT NOT NULL DEFAULT 'MANUAL',
    "ask_student_reference" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_fk" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Constraints Prisma cannot express ─────────────────────────────────────
-- Prisma does not track these. Review every later generated migration so it
-- does not drop them.

ALTER TABLE "system_settings"
  ADD CONSTRAINT "system_settings_single_row_ck" CHECK ("id" = 1),
  ADD CONSTRAINT "system_settings_default_capacity_ck"
    CHECK ("default_capacity" BETWEEN 1 AND 150),
  ADD CONSTRAINT "system_settings_default_admission_mode_ck"
    CHECK ("default_admission_mode" IN ('AUTO', 'MANUAL'));

-- The one row always exists, so reading the settings never needs a fallback.
INSERT INTO "system_settings" ("id") VALUES (1);

-- A version holds its complete rules; more keys may be added. IS TRUE makes a
-- missing key fail instead of passing as NULL. NOT VALID checks every new row
-- but leaves old development rows alone: versions are never edited.
-- TODO(D07): which rule wins is still open; the database does not decide it.
ALTER TABLE "policy_versions"
  ADD CONSTRAINT "policy_version_content_shape_ck"
    CHECK ((
      "content"->>'defaultMode' IN ('ALLOW_ALL', 'BLOCK_ALL')
      AND jsonb_typeof("content"->'blockedDomains') = 'array'
      AND jsonb_typeof("content"->'allowedDomains') = 'array'
    ) IS TRUE) NOT VALID;
