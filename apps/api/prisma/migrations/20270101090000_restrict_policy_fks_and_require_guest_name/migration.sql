-- Two approved rules the database did not enforce yet (T21.29). See
-- docs/database/constraint-review.md. No existing row changes.

-- D28: every foreign key is ON DELETE RESTRICT ON UPDATE RESTRICT. These four
-- were created with Prisma's default, ON UPDATE CASCADE.
ALTER TABLE "policy_profile_scopes"
  DROP CONSTRAINT "policy_profile_scopes_profile_id_fkey",
  DROP CONSTRAINT "policy_profile_scopes_scope_id_fkey",
  ADD CONSTRAINT "policy_profile_scopes_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "policy_profiles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "policy_profile_scopes_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "policy_version_approvals"
  DROP CONSTRAINT "policy_version_approvals_profile_id_scope_id_fkey",
  DROP CONSTRAINT "policy_version_approvals_profile_id_version_id_fkey",
  ADD CONSTRAINT "policy_version_approvals_profile_id_scope_id_fkey" FOREIGN KEY ("profile_id", "scope_id") REFERENCES "policy_profile_scopes"("profile_id", "scope_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "policy_version_approvals_profile_id_version_id_fkey" FOREIGN KEY ("profile_id", "version_id") REFERENCES "policy_versions"("profile_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Constraints Prisma cannot express ─────────────────────────────────────
-- Prisma does not track these. Review every later generated migration so it
-- does not drop them.

-- D32: a guest needs a name. NOT VALID checks every new or changed row but
-- lets the migration run where an old development row has none; the column
-- stays nullable until those rows are gone.
ALTER TABLE "participants"
  ADD CONSTRAINT "participant_display_name_present_ck"
    CHECK ("display_name" IS NOT NULL AND btrim("display_name") <> '') NOT VALID;
