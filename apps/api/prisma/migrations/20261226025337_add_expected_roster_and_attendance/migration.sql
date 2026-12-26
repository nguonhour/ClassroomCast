-- Expected roster (T16.18) and attendance records (T16.19), plus the
-- finalised time on a class and the optional student reference on a guest.
-- D32, approved on 26 December 2026 from CR-01 items 1-5; see
-- docs/database/cr-01-roster-and-attendance.md.
-- Additive only: every new column on an existing table is optional.

-- AlterTable
ALTER TABLE "classroom_sessions" ADD COLUMN     "attendance_finalised_at" TIMESTAMPTZ(6),
ADD COLUMN     "attendance_finalised_by" UUID;

-- AlterTable
ALTER TABLE "participants" ADD COLUMN     "student_reference" VARCHAR(32);

-- CreateTable
CREATE TABLE "expected_roster" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "student_reference" VARCHAR(32),
    "source" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "removed_at" TIMESTAMPTZ(6),
    "removed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expected_roster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "roster_entry_id" UUID NOT NULL,
    "participant_id" UUID,
    "first_requested_at" TIMESTAMPTZ(6),
    "automatic_status" TEXT NOT NULL,
    "corrected_status" TEXT,
    "correction_reason" TEXT,
    "corrected_by" UUID,
    "corrected_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "expected_roster_list_idx" ON "expected_roster"("classroom_session_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "expected_roster_classroom_id_uq" ON "expected_roster"("classroom_session_id", "id");

-- CreateIndex
CREATE INDEX "attendance_record_participant_idx" ON "attendance_records"("classroom_session_id", "participant_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_record_class_roster_entry_uq" ON "attendance_records"("classroom_session_id", "roster_entry_id");

-- AddForeignKey
ALTER TABLE "classroom_sessions" ADD CONSTRAINT "classroom_session_attendance_finalised_by_fk" FOREIGN KEY ("attendance_finalised_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expected_roster" ADD CONSTRAINT "expected_roster_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expected_roster" ADD CONSTRAINT "expected_roster_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expected_roster" ADD CONSTRAINT "expected_roster_removed_by_fk" FOREIGN KEY ("removed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_class_roster_entry_fk" FOREIGN KEY ("classroom_session_id", "roster_entry_id") REFERENCES "expected_roster"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_class_participant_fk" FOREIGN KEY ("classroom_session_id", "participant_id") REFERENCES "participants"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_record_corrected_by_fk" FOREIGN KEY ("corrected_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Constraints Prisma cannot express ─────────────────────────────────────
-- Prisma does not track these. Review every later generated migration so it
-- does not drop them.

ALTER TABLE "classroom_sessions"
  ADD CONSTRAINT "classroom_attendance_finalised_pair_ck"
    CHECK (("attendance_finalised_at" IS NULL) = ("attendance_finalised_by" IS NULL));

-- References are stored trimmed and in upper case, so uniqueness and matching
-- cannot be missed on letter case. The format is checked by the application.
ALTER TABLE "participants"
  ADD CONSTRAINT "participant_student_reference_normalised_ck"
    CHECK ("student_reference" <> '' AND "student_reference" = upper(btrim("student_reference")));

ALTER TABLE "expected_roster"
  ADD CONSTRAINT "expected_roster_name_not_blank_ck"
    CHECK (btrim("name") <> ''),
  ADD CONSTRAINT "expected_roster_reference_normalised_ck"
    CHECK ("student_reference" <> '' AND "student_reference" = upper(btrim("student_reference"))),
  ADD CONSTRAINT "expected_roster_source_ck"
    CHECK ("source" IN ('MANUAL', 'CSV')),
  ADD CONSTRAINT "expected_roster_removal_pair_ck"
    CHECK (("removed_at" IS NULL) = ("removed_by" IS NULL));

-- A reference is unique among the students still on a class's list. A removed
-- entry gives its reference back.
CREATE UNIQUE INDEX "expected_roster_reference_uq"
  ON "expected_roster" ("classroom_session_id", "student_reference")
  WHERE "removed_at" IS NULL;

ALTER TABLE "attendance_records"
  ADD CONSTRAINT "attendance_record_automatic_status_ck"
    CHECK ("automatic_status" IN ('PRESENT', 'LATE', 'PENDING', 'ABSENT')),
  ADD CONSTRAINT "attendance_record_corrected_status_ck"
    CHECK ("corrected_status" IN ('PRESENT', 'LATE', 'ABSENT')),
  -- Present and Late are always explained by a matched guest and a time.
  ADD CONSTRAINT "attendance_record_attended_evidence_ck"
    CHECK ("automatic_status" NOT IN ('PRESENT', 'LATE')
      OR ("participant_id" IS NOT NULL AND "first_requested_at" IS NOT NULL)),
  -- A correction is complete, with a reason, or absent.
  ADD CONSTRAINT "attendance_record_correction_complete_ck"
    CHECK (num_nonnulls("corrected_status", "correction_reason", "corrected_by", "corrected_at") IN (0, 4)),
  ADD CONSTRAINT "attendance_record_correction_reason_not_blank_ck"
    CHECK (btrim("correction_reason") <> '');
