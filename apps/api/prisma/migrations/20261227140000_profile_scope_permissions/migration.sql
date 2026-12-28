-- CreateTable
CREATE TABLE "policy_profile_scopes" (
    "profile_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,

    CONSTRAINT "policy_profile_scopes_pkey" PRIMARY KEY ("profile_id","scope_id")
);

-- CreateTable
CREATE TABLE "policy_version_approvals" (
    "profile_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,

    CONSTRAINT "policy_version_approvals_pkey" PRIMARY KEY ("profile_id","scope_id","version_id")
);

-- CreateIndex
CREATE INDEX "policy_version_approvals_profile_id_version_id_idx" ON "policy_version_approvals"("profile_id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "policy_versions_profile_id_id_key" ON "policy_versions"("profile_id", "id");

-- AddForeignKey
ALTER TABLE "policy_profile_scopes" ADD CONSTRAINT "policy_profile_scopes_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "policy_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_profile_scopes" ADD CONSTRAINT "policy_profile_scopes_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "enforcement_scopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_version_approvals" ADD CONSTRAINT "policy_version_approvals_profile_id_scope_id_fkey" FOREIGN KEY ("profile_id", "scope_id") REFERENCES "policy_profile_scopes"("profile_id", "scope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_version_approvals" ADD CONSTRAINT "policy_version_approvals_profile_id_version_id_fkey" FOREIGN KEY ("profile_id", "version_id") REFERENCES "policy_versions"("profile_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

