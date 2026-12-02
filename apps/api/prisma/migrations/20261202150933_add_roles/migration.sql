-- CreateEnum
CREATE TYPE "RoleCode" AS ENUM ('SYS', 'TCH', 'NET');

-- CreateEnum
CREATE TYPE "RoleGrantState" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "code" "RoleCode" NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserRole" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "grantState" "RoleGrantState" NOT NULL DEFAULT 'ACTIVE',
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantedById" UUID,
    "revokedAt" TIMESTAMP(3),
    "revokedById" UUID,

    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Role_code_key" ON "Role"("code");

-- CreateIndex
CREATE INDEX "UserRole_userId_grantState_idx" ON "UserRole"("userId", "grantState");

-- CreateIndex
CREATE INDEX "UserRole_roleId_idx" ON "UserRole"("roleId");

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Manual: Prisma cannot express these in schema.prisma.

-- At most one ACTIVE assignment per user and role; revoked rows are kept as history.
CREATE UNIQUE INDEX "UserRole_userId_roleId_active_key" ON "UserRole"("userId", "roleId") WHERE "grantState" = 'ACTIVE';

-- Revocation fields are set only for revoked assignments.
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_revocation_check" CHECK (
    ("grantState" = 'ACTIVE' AND "revokedAt" IS NULL AND "revokedById" IS NULL)
    OR ("grantState" = 'REVOKED' AND "revokedAt" IS NOT NULL)
);

-- Fixed role reference data (docs/requirements/roles-and-permissions.md).
INSERT INTO "Role" ("id", "code", "name") VALUES
    (gen_random_uuid(), 'SYS', 'System Administrator'),
    (gen_random_uuid(), 'TCH', 'Teacher'),
    (gen_random_uuid(), 'NET', 'IT / Network Administrator');
