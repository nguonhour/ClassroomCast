-- CreateEnum
CREATE TYPE "ClassroomState" AS ENUM ('CREATED', 'OPEN', 'ENDING', 'ENDED');

-- CreateEnum
CREATE TYPE "PublicationState" AS ENUM ('NOT_PUBLISHING', 'PUBLISHING', 'BROADCASTING', 'PAUSED', 'STOPPING', 'STOPPED', 'UNRESOLVED');

-- CreateEnum
CREATE TYPE "MediaClosureOutcome" AS ENUM ('VERIFIED', 'UNRESOLVED');

-- CreateEnum
CREATE TYPE "AdmissionState" AS ENUM ('PENDING', 'ADMITTED', 'REJECTED', 'REMOVED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "ConnectionState" AS ENUM ('CONNECTED', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "PolicyProfileLifecycleState" AS ENUM ('ACTIVE', 'DEPRECATED');

-- CreateEnum
CREATE TYPE "PolicyDefaultAction" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "ScopeAuthorizationState" AS ENUM ('AUTHORIZED', 'DISABLED');

-- CreateEnum
CREATE TYPE "PolicyLeaseState" AS ENUM ('APPLYING', 'VERIFIED', 'DEGRADED', 'RESTORING', 'RESTORED', 'UNRESOLVED');

-- CreateEnum
CREATE TYPE "PolicyOperationAction" AS ENUM ('APPLY', 'VERIFY', 'RESTORE', 'EMERGENCY_DISABLE');

-- CreateEnum
CREATE TYPE "PolicyOperationTrigger" AS ENUM ('MANUAL', 'CLASS_END', 'EXPIRY', 'EMERGENCY', 'RECOVERY');

-- CreateEnum
CREATE TYPE "PolicyOperationResult" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'UNRESOLVED');

-- CreateEnum
CREATE TYPE "ActorKind" AS ENUM ('USER', 'SYSTEM', 'SERVICE');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('ALLOWED', 'DENIED', 'COMPLETED', 'FAILED', 'UNRESOLVED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassroomSession" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "joinCodeHash" TEXT,
    "classroomState" "ClassroomState" NOT NULL DEFAULT 'CREATED',
    "openedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "mediaRoomId" TEXT,
    "publicationState" "PublicationState" NOT NULL DEFAULT 'NOT_PUBLISHING',
    "publicationVersion" INTEGER NOT NULL DEFAULT 0,
    "mediaClosureOutcome" "MediaClosureOutcome",

    CONSTRAINT "ClassroomSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Participant" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "identityReference" TEXT,
    "admissionState" "AdmissionState" NOT NULL DEFAULT 'PENDING',
    "connectionState" "ConnectionState" NOT NULL DEFAULT 'DISCONNECTED',
    "blockedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "decisionReference" TEXT,

    CONSTRAINT "Participant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyProfile" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "lifecycleState" "PolicyProfileLifecycleState" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "PolicyProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyVersion" (
    "id" UUID NOT NULL,
    "profileId" UUID NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "contentReference" TEXT NOT NULL,
    "defaultAction" "PolicyDefaultAction",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByReference" TEXT,

    CONSTRAINT "PolicyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnforcementScope" (
    "id" UUID NOT NULL,
    "adapterType" TEXT NOT NULL,
    "networkSelector" TEXT NOT NULL,
    "capabilityReference" TEXT,
    "secretReference" TEXT,
    "authorizationState" "ScopeAuthorizationState" NOT NULL,

    CONSTRAINT "EnforcementScope_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyLease" (
    "id" UUID NOT NULL,
    "scopeId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "desiredPolicyVersionId" UUID NOT NULL,
    "originalConfigurationReference" TEXT,
    "ownedChangesReference" TEXT,
    "desiredState" TEXT,
    "leaseState" "PolicyLeaseState" NOT NULL DEFAULT 'APPLYING',
    "lastOperationId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyLease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyOperation" (
    "id" UUID NOT NULL,
    "leaseId" UUID NOT NULL,
    "operationId" TEXT NOT NULL,
    "action" "PolicyOperationAction" NOT NULL,
    "triggerType" "PolicyOperationTrigger",
    "requesterReference" TEXT NOT NULL,
    "requestedState" TEXT,
    "adapterAcceptedState" TEXT,
    "observedState" TEXT,
    "verifiedState" TEXT,
    "resultState" "PolicyOperationResult" NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "verificationAt" TIMESTAMP(3),

    CONSTRAINT "PolicyOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "actorKind" "ActorKind" NOT NULL,
    "actorId" TEXT NOT NULL,
    "initiatorKind" "ActorKind",
    "initiatorId" TEXT,
    "action" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" "AuditOutcome" NOT NULL,
    "sessionId" UUID,
    "scopeId" UUID,
    "operationId" TEXT,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassroomSession_teacherId_idx" ON "ClassroomSession"("teacherId");

-- CreateIndex
CREATE INDEX "Participant_sessionId_admissionState_idx" ON "Participant"("sessionId", "admissionState");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyVersion_profileId_versionNumber_key" ON "PolicyVersion"("profileId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyLease_lastOperationId_key" ON "PolicyLease"("lastOperationId");

-- CreateIndex
CREATE INDEX "PolicyLease_scopeId_leaseState_idx" ON "PolicyLease"("scopeId", "leaseState");

-- CreateIndex
CREATE INDEX "PolicyLease_sessionId_idx" ON "PolicyLease"("sessionId");

-- CreateIndex
CREATE INDEX "PolicyOperation_leaseId_idx" ON "PolicyOperation"("leaseId");

-- CreateIndex
CREATE INDEX "PolicyOperation_resultState_idx" ON "PolicyOperation"("resultState");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyOperation_requesterReference_operationId_key" ON "PolicyOperation"("requesterReference", "operationId");

-- CreateIndex
CREATE INDEX "AuditEvent_occurredAt_idx" ON "AuditEvent"("occurredAt");

-- CreateIndex
CREATE INDEX "AuditEvent_sessionId_idx" ON "AuditEvent"("sessionId");

-- CreateIndex
CREATE INDEX "AuditEvent_scopeId_idx" ON "AuditEvent"("scopeId");

-- AddForeignKey
ALTER TABLE "ClassroomSession" ADD CONSTRAINT "ClassroomSession_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassroomSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "PolicyProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyLease" ADD CONSTRAINT "PolicyLease_scopeId_fkey" FOREIGN KEY ("scopeId") REFERENCES "EnforcementScope"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyLease" ADD CONSTRAINT "PolicyLease_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassroomSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyLease" ADD CONSTRAINT "PolicyLease_desiredPolicyVersionId_fkey" FOREIGN KEY ("desiredPolicyVersionId") REFERENCES "PolicyVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyLease" ADD CONSTRAINT "PolicyLease_lastOperationId_fkey" FOREIGN KEY ("lastOperationId") REFERENCES "PolicyOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyOperation" ADD CONSTRAINT "PolicyOperation_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "PolicyLease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClassroomSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_scopeId_fkey" FOREIGN KEY ("scopeId") REFERENCES "EnforcementScope"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
