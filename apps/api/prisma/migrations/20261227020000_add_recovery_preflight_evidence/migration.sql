-- Existing inspections have only a digest and require a fresh inspection.
CREATE TABLE "policy_recovery_inspection_snapshots" (
  "id" UUID PRIMARY KEY,
  "recovery_attempt_id" UUID NOT NULL,
  "inspection_revision" INTEGER NOT NULL CHECK ("inspection_revision" > 0),
  "observed_configuration" JSONB NOT NULL CHECK ((jsonb_typeof("observed_configuration") = 'object' AND "observed_configuration"->'schemaVersion' = '1'::jsonb) IS TRUE),
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "recovery_snapshot_revision_uq" UNIQUE ("recovery_attempt_id", "inspection_revision"),
  CONSTRAINT "recovery_snapshot_attempt_fk" FOREIGN KEY ("recovery_attempt_id") REFERENCES "policy_recovery_attempts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE TABLE "policy_recovery_execution_plans" (
  "id" UUID PRIMARY KEY,
  "recovery_attempt_id" UUID NOT NULL,
  "inspection_revision" INTEGER NOT NULL CHECK ("inspection_revision" > 0),
  "created_by_user_id" UUID NOT NULL,
  "plan" JSONB NOT NULL CHECK ((jsonb_typeof("plan") = 'object' AND "plan"->'schemaVersion' = '1'::jsonb) IS TRUE),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recovery_plan_snapshot_fk" FOREIGN KEY ("recovery_attempt_id", "inspection_revision") REFERENCES "policy_recovery_inspection_snapshots"("recovery_attempt_id", "inspection_revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "recovery_plan_attempt_fk" FOREIGN KEY ("recovery_attempt_id") REFERENCES "policy_recovery_attempts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "recovery_plan_user_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "recovery_plan_revision_idx" ON "policy_recovery_execution_plans" ("recovery_attempt_id", "inspection_revision");
CREATE FUNCTION "protect_recovery_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Recovery inspection and plan evidence is immutable';
END;
$$;
CREATE TRIGGER "recovery_snapshot_immutable" BEFORE UPDATE OR DELETE ON "policy_recovery_inspection_snapshots" FOR EACH ROW EXECUTE FUNCTION "protect_recovery_evidence"();
CREATE TRIGGER "recovery_plan_immutable" BEFORE UPDATE OR DELETE ON "policy_recovery_execution_plans" FOR EACH ROW EXECUTE FUNCTION "protect_recovery_evidence"();
