-- Admission requests (T13.36) and participant sessions (T13.38), added at
-- the team member's instruction on 11 December 2026. Both tables are outside
-- the 16-entity MVP of D25 and are not approved; see
-- docs/database/cr-02-admission-requests-and-participant-sessions.md.
-- Participant keeps the current admission and connection state, and no
-- application code writes these tables yet.

-- CreateTable
CREATE TABLE "admission_requests" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "participant_id" UUID NOT NULL,
    "display_name" VARCHAR(200) NOT NULL,
    "request_state" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admission_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_sessions" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "participant_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participant_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admission_request_queue_idx" ON "admission_requests"("classroom_session_id", "request_state", "requested_at");

-- CreateIndex
CREATE INDEX "admission_request_participant_idx" ON "admission_requests"("participant_id", "requested_at");

-- CreateIndex
CREATE INDEX "participant_session_participant_idx" ON "participant_sessions"("participant_id", "started_at");

-- CreateIndex
CREATE INDEX "participant_session_open_idx" ON "participant_sessions"("classroom_session_id", "ended_at");

-- AddForeignKey
ALTER TABLE "admission_requests" ADD CONSTRAINT "admission_request_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "admission_requests" ADD CONSTRAINT "admission_request_class_participant_fk" FOREIGN KEY ("classroom_session_id", "participant_id") REFERENCES "participants"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "admission_requests" ADD CONSTRAINT "admission_request_decided_by_fk" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_session_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_session_class_participant_fk" FOREIGN KEY ("classroom_session_id", "participant_id") REFERENCES "participants"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Constraints Prisma cannot express ─────────────────────────────────────
-- Prisma does not track these. Review every later generated migration so it
-- does not drop them.

ALTER TABLE "admission_requests"
  ADD CONSTRAINT "admission_request_display_name_not_blank_ck"
    CHECK (btrim("display_name") <> ''),
  -- A decider is recorded only with the time of the decision. An automatic
  -- decision has a time and no decider.
  ADD CONSTRAINT "admission_request_decision_pair_ck"
    CHECK ("decided_by" IS NULL OR "decided_at" IS NOT NULL);

ALTER TABLE "participant_sessions"
  ADD CONSTRAINT "participant_session_time_order_ck"
    CHECK ("ended_at" IS NULL OR "ended_at" >= "started_at");
