-- Recovery history is independent of the transient ownership row. No existing
-- lease, operation, audit, or ownership row is updated by this migration.
CREATE TABLE "policy_recovery_attempts" (
  "id" UUID NOT NULL,
  "target_key" TEXT NOT NULL,
  "scope_id" UUID NOT NULL,
  "policy_lease_id" UUID,
  "initiated_by_user_id" UUID NOT NULL,
  "status" TEXT NOT NULL,
  "workers_stopped_attested_at" TIMESTAMPTZ(6) NOT NULL,
  "adguard_restart_attested_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  "failure_code" VARCHAR(64),
  "verification_summary" JSONB,
  CONSTRAINT "policy_recovery_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recovery_attempt_status_ck" CHECK ("status" IN ('INSPECTING', 'AWAITING_OPERATOR_DECISIONS', 'VERIFYING', 'COMPLETED', 'FAILED', 'SUPERSEDED')),
  CONSTRAINT "recovery_attempt_terminal_ck" CHECK (("status" IN ('COMPLETED', 'FAILED', 'SUPERSEDED')) = ("completed_at" IS NOT NULL)),
  CONSTRAINT "recovery_attempt_failure_code_ck" CHECK ("failure_code" IS NULL OR "failure_code" ~ '^[A-Z0-9_]{1,64}$'),
  CONSTRAINT "recovery_attempt_summary_ck" CHECK ("verification_summary" IS NULL OR (jsonb_typeof("verification_summary") = 'object' AND "verification_summary"->'schemaVersion' = '1'::jsonb AND octet_length("verification_summary"::text) <= 8192) IS TRUE),
  CONSTRAINT "recovery_attempt_completed_summary_ck" CHECK ("status" <> 'COMPLETED' OR "verification_summary" IS NOT NULL),
  CONSTRAINT "recovery_attempt_scope_fk" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "recovery_attempt_lease_fk" FOREIGN KEY ("policy_lease_id") REFERENCES "policy_leases"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "recovery_attempt_user_fk" FOREIGN KEY ("initiated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "recovery_attempt_id_target_uq" UNIQUE ("id", "target_key")
);
CREATE UNIQUE INDEX "recovery_attempt_one_active_target_uq" ON "policy_recovery_attempts" ("target_key") WHERE "status" IN ('INSPECTING', 'AWAITING_OPERATOR_DECISIONS', 'VERIFYING');
CREATE INDEX "recovery_attempt_scope_created_idx" ON "policy_recovery_attempts" ("scope_id", "created_at");
CREATE INDEX "recovery_attempt_lease_idx" ON "policy_recovery_attempts" ("policy_lease_id");
CREATE FUNCTION "validate_recovery_attempt_transition"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> NEW."status" AND NOT (
    (OLD."status" = 'INSPECTING' AND NEW."status" IN ('AWAITING_OPERATOR_DECISIONS', 'VERIFYING', 'FAILED', 'SUPERSEDED')) OR
    (OLD."status" = 'AWAITING_OPERATOR_DECISIONS' AND NEW."status" IN ('INSPECTING', 'VERIFYING', 'FAILED', 'SUPERSEDED')) OR
    (OLD."status" = 'VERIFYING' AND NEW."status" IN ('INSPECTING', 'AWAITING_OPERATOR_DECISIONS', 'COMPLETED', 'FAILED', 'SUPERSEDED'))
  ) THEN RAISE EXCEPTION 'Invalid recovery attempt transition'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "recovery_attempt_transition" BEFORE UPDATE OF "status" ON "policy_recovery_attempts" FOR EACH ROW EXECUTE FUNCTION "validate_recovery_attempt_transition"();
-- A recovery lease, if supplied, must belong to the selected scope.
CREATE UNIQUE INDEX "policy_lease_id_scope_recovery_uq" ON "policy_leases" ("id", "scope_id");
ALTER TABLE "policy_recovery_attempts" ADD CONSTRAINT "recovery_attempt_lease_scope_fk" FOREIGN KEY ("policy_lease_id", "scope_id") REFERENCES "policy_leases"("id", "scope_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "policy_recovery_findings" (
  "id" UUID NOT NULL,
  "recovery_attempt_id" UUID NOT NULL,
  "inspection_revision" INTEGER NOT NULL,
  "kind" VARCHAR(32) NOT NULL,
  "value" VARCHAR(2048) NOT NULL,
  "baseline_count" INTEGER NOT NULL,
  "observed_count" INTEGER NOT NULL,
  "snapshot_applied" BOOLEAN,
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  "resolution_state" VARCHAR(32) NOT NULL,
  CONSTRAINT "policy_recovery_findings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recovery_finding_attempt_fk" FOREIGN KEY ("recovery_attempt_id") REFERENCES "policy_recovery_attempts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "recovery_finding_revision_ck" CHECK ("inspection_revision" > 0),
  CONSTRAINT "recovery_finding_kind_ck" CHECK ("kind" IN ('USER_RULE', 'BLOCKED_SERVICE')),
  CONSTRAINT "recovery_finding_value_ck" CHECK (length("value") > 0),
  CONSTRAINT "recovery_finding_counts_ck" CHECK ("baseline_count" >= 0 AND "observed_count" >= 0 AND ("kind" <> 'BLOCKED_SERVICE' OR ("baseline_count" <= 1 AND "observed_count" <= 1))),
  CONSTRAINT "recovery_finding_resolution_ck" CHECK ("resolution_state" IN ('PENDING', 'RESOLVED'))
);
CREATE INDEX "recovery_finding_attempt_revision_idx" ON "policy_recovery_findings" ("recovery_attempt_id", "inspection_revision");

ALTER TABLE "policy_target_ownership" ADD COLUMN "recovery_attempt_id" UUID;
CREATE UNIQUE INDEX "policy_target_recovery_attempt_uq" ON "policy_target_ownership" ("recovery_attempt_id");
ALTER TABLE "policy_target_ownership" ADD CONSTRAINT "policy_target_recovery_attempt_fk" FOREIGN KEY ("recovery_attempt_id") REFERENCES "policy_recovery_attempts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "policy_target_ownership" ADD CONSTRAINT "policy_target_recovery_identity_fk" FOREIGN KEY ("recovery_attempt_id", "target_key") REFERENCES "policy_recovery_attempts"("id", "target_key") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "policy_target_ownership" ADD CONSTRAINT "policy_target_recovery_unresolved_ck" CHECK ("recovery_attempt_id" IS NULL OR "state" = 'UNRESOLVED');

ALTER TABLE "audit_events" ADD COLUMN "recovery_attempt_id" UUID, ADD COLUMN "recovery_details" JSONB;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_recovery_attempt_fk" FOREIGN KEY ("recovery_attempt_id") REFERENCES "policy_recovery_attempts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_recovery_details_ck" CHECK ("recovery_details" IS NULL OR ("recovery_attempt_id" IS NOT NULL AND jsonb_typeof("recovery_details") = 'object' AND "recovery_details"->'schemaVersion' = '1'::jsonb AND octet_length("recovery_details"::text) <= 8192) IS TRUE);
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_recovery_decision_ck" CHECK ("action" <> 'RECOVERY_FINDING_DECISION' OR ("recovery_attempt_id" IS NOT NULL AND "actor_kind" = 'USER' AND "actor_user_id" IS NOT NULL AND "scope_id" IS NOT NULL AND "recovery_details"->>'decision' IN ('KEEP', 'REMOVE', 'UNABLE_TO_DETERMINE') AND jsonb_typeof("recovery_details"->'findingId') = 'string' AND jsonb_typeof("recovery_details"->'inspectionRevision') = 'number' AND jsonb_typeof("recovery_details"->'reason') = 'string' AND length("recovery_details"->>'reason') BETWEEN 1 AND 1000 AND "recovery_details" - ARRAY['schemaVersion','findingId','inspectionRevision','decision','reason'] = '{}'::jsonb) IS TRUE);
CREATE INDEX "audit_event_recovery_idx" ON "audit_events" ("recovery_attempt_id", "occurred_at" DESC);

CREATE FUNCTION "validate_recovery_decision_reference"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."action" = 'RECOVERY_FINDING_DECISION' AND NOT EXISTS (
    SELECT 1 FROM "policy_recovery_findings" f
    JOIN "policy_recovery_attempts" a ON a."id" = f."recovery_attempt_id"
    WHERE f."id"::text = NEW."recovery_details"->>'findingId'
      AND f."inspection_revision"::text = NEW."recovery_details"->>'inspectionRevision'
      AND a."id" = NEW."recovery_attempt_id" AND a."scope_id" = NEW."scope_id"
  ) THEN
    RAISE EXCEPTION 'Recovery decision must reference a finding in the attempt, scope, and inspection revision';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "recovery_decision_reference" BEFORE INSERT OR UPDATE ON "audit_events" FOR EACH ROW EXECUTE FUNCTION "validate_recovery_decision_reference"();

-- Recovery decisions are append-only; revisions create a new audit event.
CREATE FUNCTION "protect_recovery_decision_audit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."action" = 'RECOVERY_FINDING_DECISION' THEN
    RAISE EXCEPTION 'Recovery decision audit events are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "recovery_decision_audit_immutable" BEFORE UPDATE OR DELETE ON "audit_events" FOR EACH ROW EXECUTE FUNCTION "protect_recovery_decision_audit"();
