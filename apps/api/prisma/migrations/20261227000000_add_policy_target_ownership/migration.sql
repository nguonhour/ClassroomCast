-- Preserve existing operations; NULL means the original request is unknown.
ALTER TABLE "policy_operations" ADD COLUMN "request_fingerprint" TEXT;

CREATE TABLE "policy_target_ownership" (
  "target_key" TEXT NOT NULL,
  "owner_token" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "policy_target_ownership_pkey" PRIMARY KEY ("target_key"),
  CONSTRAINT "policy_target_ownership_state_ck" CHECK ("state" IN ('ACTIVE', 'UNRESOLVED'))
);

-- Existing leases need explicit review; never infer that AdGuard is clean.
INSERT INTO "policy_target_ownership" ("target_key", "owner_token", "state")
SELECT 'classroomcast:adguard:single-target:v1', 'legacy-migration', 'UNRESOLVED'
WHERE EXISTS (
  SELECT 1 FROM "policy_leases"
  WHERE "lease_state" IN ('APPLYING', 'VERIFIED', 'DEGRADED', 'RESTORING', 'UNRESOLVED')
);
