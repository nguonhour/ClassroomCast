-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "username" VARCHAR(254),
    "email" VARCHAR(254),
    "full_name" VARCHAR(200) NOT NULL,
    "password_hash" TEXT,
    "account_status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "assigned_by" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_by" UUID,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "last_used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "revocation_reason" TEXT,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_session_tokens" (
    "id" UUID NOT NULL,
    "auth_session_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "auth_session_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classroom_sessions" (
    "id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "join_code_hash" TEXT NOT NULL,
    "classroom_state" TEXT NOT NULL,
    "admission_mode" TEXT NOT NULL,
    "opened_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "classroom_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participants" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "identity_reference" TEXT NOT NULL,
    "display_name" VARCHAR(200),
    "admission_state" TEXT NOT NULL,
    "connection_state" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "admitted_at" TIMESTAMPTZ(6),
    "rejected_at" TIMESTAMPTZ(6),
    "blocked_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),
    "last_seen_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broadcast_sessions" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "sfu_room_reference" TEXT NOT NULL,
    "publication_reference" TEXT,
    "broadcast_state" TEXT NOT NULL,
    "publication_version" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broadcast_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_profiles" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_versions" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enforcement_scopes" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "adapter_type" VARCHAR(64) NOT NULL,
    "network_selector" TEXT NOT NULL,
    "secret_reference" TEXT,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enforcement_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_scope_grants" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "granted_by" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_by" UUID,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "user_scope_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_leases" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "policy_version_id" UUID NOT NULL,
    "original_configuration" JSONB,
    "owned_changes" JSONB,
    "lease_state" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_leases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_operations" (
    "id" UUID NOT NULL,
    "policy_lease_id" UUID NOT NULL,
    "operation_id" TEXT NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "requested_state" TEXT NOT NULL,
    "accepted_state" TEXT,
    "observed_state" TEXT,
    "verified_state" TEXT,
    "result_state" TEXT NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "external_operation_reference" TEXT,

    CONSTRAINT "policy_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_operations" (
    "id" UUID NOT NULL,
    "classroom_session_id" UUID NOT NULL,
    "participant_id" UUID,
    "broadcast_session_id" UUID,
    "operation_id" TEXT NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "progress_state" TEXT NOT NULL,
    "result_state" TEXT NOT NULL,
    "requested_version" INTEGER,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_at" TIMESTAMPTZ(6),
    "external_operation_reference" TEXT,

    CONSTRAINT "class_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "actor_kind" TEXT NOT NULL,
    "actor_user_id" UUID,
    "actor_reference" TEXT,
    "initiator_kind" TEXT,
    "initiator_id" TEXT,
    "action" VARCHAR(64) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" TEXT NOT NULL,
    "classroom_session_id" UUID,
    "scope_id" UUID,
    "operation_id" TEXT,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_username_uq" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "user_email_uq" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "role_code_uq" ON "roles"("code");

-- CreateIndex
CREATE INDEX "auth_session_user_active_idx" ON "auth_sessions"("user_id", "revoked_at", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "auth_session_token_hash_uq" ON "auth_session_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "auth_session_token_session_expiry_idx" ON "auth_session_tokens"("auth_session_id", "expires_at");

-- CreateIndex
CREATE INDEX "classroom_session_join_code_idx" ON "classroom_sessions"("join_code_hash");

-- CreateIndex
CREATE INDEX "classroom_session_teacher_recent_idx" ON "classroom_sessions"("teacher_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "participant_roster_idx" ON "participants"("classroom_session_id", "admission_state", "requested_at");

-- CreateIndex
CREATE INDEX "participant_identity_idx" ON "participants"("classroom_session_id", "identity_reference");

-- CreateIndex
CREATE UNIQUE INDEX "participant_classroom_id_uq" ON "participants"("classroom_session_id", "id");

-- CreateIndex
CREATE INDEX "broadcast_session_history_idx" ON "broadcast_sessions"("classroom_session_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "broadcast_session_classroom_id_uq" ON "broadcast_sessions"("classroom_session_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "policy_version_profile_number_uq" ON "policy_versions"("profile_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "policy_operation_lease_key_uq" ON "policy_operations"("policy_lease_id", "operation_id");

-- CreateIndex
CREATE UNIQUE INDEX "class_operation_class_key_uq" ON "class_operations"("classroom_session_id", "operation_id");

-- CreateIndex
CREATE INDEX "audit_event_occurred_idx" ON "audit_events"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_event_actor_idx" ON "audit_events"("actor_user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_event_classroom_idx" ON "audit_events"("classroom_session_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_event_scope_idx" ON "audit_events"("scope_id", "occurred_at" DESC);

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_role_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_role_role_fk" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_role_assigned_by_fk" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_role_revoked_by_fk" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_session_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auth_session_tokens" ADD CONSTRAINT "auth_session_token_session_fk" FOREIGN KEY ("auth_session_id") REFERENCES "auth_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "classroom_sessions" ADD CONSTRAINT "classroom_session_teacher_fk" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "participants" ADD CONSTRAINT "participant_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "broadcast_sessions" ADD CONSTRAINT "broadcast_session_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "policy_versions" ADD CONSTRAINT "policy_version_profile_fk" FOREIGN KEY ("profile_id") REFERENCES "policy_profiles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_scope_grants" ADD CONSTRAINT "user_scope_grant_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_scope_grants" ADD CONSTRAINT "user_scope_grant_scope_fk" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_scope_grants" ADD CONSTRAINT "user_scope_grant_granted_by_fk" FOREIGN KEY ("granted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_scope_grants" ADD CONSTRAINT "user_scope_grant_revoked_by_fk" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "policy_leases" ADD CONSTRAINT "policy_lease_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "policy_leases" ADD CONSTRAINT "policy_lease_scope_fk" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "policy_leases" ADD CONSTRAINT "policy_lease_version_fk" FOREIGN KEY ("policy_version_id") REFERENCES "policy_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "policy_operations" ADD CONSTRAINT "policy_operation_lease_fk" FOREIGN KEY ("policy_lease_id") REFERENCES "policy_leases"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "class_operations" ADD CONSTRAINT "class_operation_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "class_operations" ADD CONSTRAINT "class_operation_class_participant_fk" FOREIGN KEY ("classroom_session_id", "participant_id") REFERENCES "participants"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "class_operations" ADD CONSTRAINT "class_operation_class_broadcast_fk" FOREIGN KEY ("classroom_session_id", "broadcast_session_id") REFERENCES "broadcast_sessions"("classroom_session_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_actor_user_fk" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_classroom_fk" FOREIGN KEY ("classroom_session_id") REFERENCES "classroom_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_event_scope_fk" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================
-- Hand-written constraints that Prisma schema syntax cannot express.
-- Source: docs/database/postgresql-physical-design.md §5, §6, §10.
-- Prisma does not track these. When generating a later migration, check that
-- it does not DROP any of them.
--
-- Deliberately NOT created yet (vocabulary or policy still unresolved; see
-- TODO markers in schema.prisma):
--   classroom_state_ck, classroom_ended_at_ck, broadcast_state_ck,
--   broadcast_one_active_per_class_uq, policy_lease_state_ck,
--   policy_lease_one_active_per_scope_uq, policy_operation_result_ck,
--   class_operation_progress_ck, class_operation_result_ck, audit_outcome_ck,
--   unique join-code and participant-identity indexes, case-insensitive
--   login indexes, policy-version immutability trigger, audit append-only
--   privileges.
-- ============================================================================

-- users
ALTER TABLE "users"
  ADD CONSTRAINT "user_account_status_ck"
    CHECK ("account_status" IN ('ACTIVE', 'DISABLED')),
  ADD CONSTRAINT "user_has_login_identifier_ck"
    CHECK ("username" IS NOT NULL OR "email" IS NOT NULL);

-- roles
ALTER TABLE "roles"
  ADD CONSTRAINT "role_status_ck"
    CHECK ("status" IN ('ACTIVE', 'INACTIVE'));

-- user_roles: revocation actor and time are set together; one active
-- assignment per (user, role) while revoked rows stay as history.
ALTER TABLE "user_roles"
  ADD CONSTRAINT "user_role_revocation_pair_ck"
    CHECK (("revoked_by" IS NULL) = ("revoked_at" IS NULL));

CREATE UNIQUE INDEX "user_role_one_active_uq"
  ON "user_roles" ("user_id", "role_id")
  WHERE "revoked_at" IS NULL;

-- classroom_sessions
ALTER TABLE "classroom_sessions"
  ADD CONSTRAINT "classroom_admission_mode_ck"
    CHECK ("admission_mode" IN ('AUTO', 'MANUAL'));

-- participants: admission and connection are independent dimensions.
ALTER TABLE "participants"
  ADD CONSTRAINT "participant_admission_state_ck"
    CHECK ("admission_state" IN ('PENDING', 'ADMITTED', 'REJECTED', 'REMOVED', 'BLOCKED')),
  ADD CONSTRAINT "participant_connection_state_ck"
    CHECK ("connection_state" IN ('CONNECTED', 'DISCONNECTED'));

-- policy_profiles / policy_versions
ALTER TABLE "policy_profiles"
  ADD CONSTRAINT "policy_profile_status_ck"
    CHECK ("status" IN ('ACTIVE', 'INACTIVE'));

ALTER TABLE "policy_versions"
  ADD CONSTRAINT "policy_version_number_positive_ck"
    CHECK ("version_number" > 0);

-- enforcement_scopes
ALTER TABLE "enforcement_scopes"
  ADD CONSTRAINT "enforcement_scope_status_ck"
    CHECK ("status" IN ('ACTIVE', 'INACTIVE'));

-- user_scope_grants: same pattern as user_roles.
ALTER TABLE "user_scope_grants"
  ADD CONSTRAINT "user_scope_grant_revocation_pair_ck"
    CHECK (("revoked_by" IS NULL) = ("revoked_at" IS NULL));

CREATE UNIQUE INDEX "user_scope_grant_one_active_uq"
  ON "user_scope_grants" ("user_id", "scope_id")
  WHERE "revoked_at" IS NULL;

-- policy_operations
ALTER TABLE "policy_operations"
  ADD CONSTRAINT "policy_operation_retry_nonnegative_ck"
    CHECK ("retry_count" >= 0);

-- class_operations: at most one target. (Same-classroom composite FKs are
-- generated from schema.prisma above.)
ALTER TABLE "class_operations"
  ADD CONSTRAINT "class_operation_target_xor_ck"
    CHECK ("participant_id" IS NULL OR "broadcast_session_id" IS NULL);

-- audit_events: a USER actor references users; SYSTEM/SERVICE actors carry
-- a fixed opaque reference instead. Initiator fields are set together.
ALTER TABLE "audit_events"
  ADD CONSTRAINT "audit_event_actor_kind_ck"
    CHECK ("actor_kind" IN ('USER', 'SYSTEM', 'SERVICE')),
  ADD CONSTRAINT "audit_event_initiator_kind_ck"
    CHECK ("initiator_kind" IS NULL OR "initiator_kind" IN ('USER', 'SYSTEM', 'SERVICE')),
  ADD CONSTRAINT "audit_event_actor_consistency_ck"
    CHECK (
      ("actor_kind" = 'USER' AND "actor_user_id" IS NOT NULL AND "actor_reference" IS NULL)
      OR ("actor_kind" IN ('SYSTEM', 'SERVICE') AND "actor_user_id" IS NULL AND "actor_reference" IS NOT NULL)
    ),
  ADD CONSTRAINT "audit_event_initiator_pair_ck"
    CHECK (("initiator_kind" IS NULL) = ("initiator_id" IS NULL));
