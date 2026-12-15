-- Media grants (T13.75), added at the team member's instruction on
-- 11 December 2026. The table is outside the 16-entity MVP of D25 and is not
-- approved; see docs/database/cr-02-admission-requests-and-participant-sessions.md.
-- It records that a media permission was issued; the signed LiveKit token is
-- never stored. No application code writes this table yet.

-- CreateTable
CREATE TABLE "media_grants" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "broadcast_session_id" UUID NOT NULL,
    "participant_id" UUID,
    "teacher_id" UUID,
    "permission" TEXT NOT NULL,
    "sfu_identity" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_grant_active_idx" ON "media_grants"("classroom_session_id", "revoked_at", "expires_at");

-- CreateIndex
CREATE INDEX "media_grant_participant_idx" ON "media_grants"("participant_id", "issued_at");

-- CreateIndex
CREATE INDEX "media_grant_teacher_idx" ON "media_grants"("teacher_id", "issued_at");

-- AddForeignKey
ALTER TABLE "media_grants" ADD CONSTRAINT "media_grant_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_grants" ADD CONSTRAINT "media_grant_class_broadcast_fk" FOREIGN KEY ("classroom_session_id", "broadcast_session_id") REFERENCES "broadcast_sessions"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_grants" ADD CONSTRAINT "media_grant_class_participant_fk" FOREIGN KEY ("classroom_session_id", "participant_id") REFERENCES "participants"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_grants" ADD CONSTRAINT "media_grant_teacher_fk" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Constraints Prisma cannot express ─────────────────────────────────────
-- Prisma does not track these. Review every later generated migration so it
-- does not drop them.

ALTER TABLE "media_grants"
  -- Exactly one grantee: a student (participant) or a teacher (user).
  ADD CONSTRAINT "media_grant_grantee_xor_ck"
    CHECK (("participant_id" IS NULL) <> ("teacher_id" IS NULL)),
  -- The publish/subscribe split the media token service already uses.
  ADD CONSTRAINT "media_grant_permission_ck"
    CHECK ("permission" IN ('PUBLISH', 'SUBSCRIBE')),
  -- Students are subscribe-only (detailed database design, Participant).
  ADD CONSTRAINT "media_grant_student_subscribe_only_ck"
    CHECK ("participant_id" IS NULL OR "permission" = 'SUBSCRIBE'),
  ADD CONSTRAINT "media_grant_sfu_identity_not_blank_ck"
    CHECK (btrim("sfu_identity") <> ''),
  ADD CONSTRAINT "media_grant_expiry_after_issue_ck"
    CHECK ("expires_at" > "issued_at"),
  ADD CONSTRAINT "media_grant_revocation_time_ck"
    CHECK ("revoked_at" IS NULL OR "revoked_at" >= "issued_at");
