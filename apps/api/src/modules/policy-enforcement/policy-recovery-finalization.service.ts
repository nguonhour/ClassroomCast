import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import {
  type AuditOutcome,
  type RecoveryAuditAction,
  recordAudit,
} from '../audit/audit.service';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import {
  ACTIVE_POLICY_LEASE_STATES,
  PolicyLeaseService,
} from './policy-lease.service';
import {
  PolicyRecoveryVerificationService,
  type VerificationOutcome,
} from './policy-recovery-verification.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { auditRecoveryRejection } from './recovery-audit';
import {
  VERIFICATION_CATEGORIES,
  type VerificationComparison,
  type VerificationPlan,
} from './recovery-verification';
import {
  RECOVERY_CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';

type Actor = { id: string; roles: readonly string[] };

/** Everything finalization proved before the fresh AdGuard read. */
interface FinalizationEvidence {
  ownerToken: string;
  selector: string;
  leaseId: string;
  executionId: string;
  verificationId: string;
  verificationSequence: number;
  plan: VerificationPlan;
}

const conflict = (code: string) => new ConflictException({ code });

/**
 * Phase 6: owner-checked finalization and ownership release.
 *
 * 1. Check (short transaction, ownership row locked): NET, exact-scope grant,
 *    the attempt is VERIFYING and still owns the UNRESOLVED target, its lease
 *    is the only active lease and is UNRESOLVED in the same scope, the latest
 *    execution completed the current plan, and the verification with the
 *    highest sequence number passed for that plan, execution and revision.
 * 2. Fresh read-only AdGuard check, no transaction open: authentication,
 *    health and the complete configuration compared with the plan.
 * 3. Commit (one transaction): repeat every check of step 1, require the same
 *    owner token, execution and verification, then record
 *    RECOVERY_FINALIZATION_STARTED, move the lease UNRESOLVED -> RESTORED,
 *    the attempt VERIFYING -> COMPLETED, release the target and record
 *    RECOVERY_FINALIZATION_COMPLETED. Any error rolls all of it back.
 *
 * A failed or differing fresh check records RECOVERY_FINALIZATION_FAILED and
 * returns the attempt to INSPECTING (approved D11 option A). Nothing here
 * writes to AdGuard, retries, or consults lease `expiresAt`.
 */
@Injectable()
export class PolicyRecoveryFinalizationService {
  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
    private readonly verification: PolicyRecoveryVerificationService,
  ) {}

  async finalize(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    planId: string,
  ) {
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      const evidence = await this.db.$transaction((tx) =>
        this.check(tx, actor.id, scopeId, attemptId, planId),
      );
      const outcome = await this.verification.observe(
        evidence.selector,
        evidence.plan,
      );
      if (outcome.kind !== 'COMPARED' || !outcome.comparison.passed)
        return await this.fail(actor.id, scopeId, attemptId, evidence, outcome);
      return await this.db.$transaction((tx) =>
        this.commit(
          tx,
          actor.id,
          scopeId,
          attemptId,
          evidence,
          outcome.comparison,
        ),
      );
    } catch (error) {
      if (!(error instanceof FinalizationFailedException))
        await auditRecoveryRejection(this.db, {
          actorId: actor.id,
          scopeId,
          attemptId,
          action: 'RECOVERY_FINALIZATION_REJECTED',
          error,
          planId,
        });
      throw error;
    }
  }

  /**
   * Every database precondition for finalization. Runs under the ownership
   * row lock, before the AdGuard read and again inside the commit.
   */
  private async check(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    planId: string,
  ): Promise<FinalizationEvidence> {
    const attempt = await tx.policyRecoveryAttempt.findFirst({
      where: { id: attemptId, scopeId, targetKey: ADGUARD_MVP_TARGET },
      select: { status: true, policyLeaseId: true },
    });
    if (attempt?.status === 'COMPLETED')
      throw conflict('RECOVERY_ALREADY_FINALIZED');
    const target = await this.lockTarget(tx, attemptId);
    const scope = await this.leases.lockAndAuthorizeScope(
      tx,
      actorId,
      scopeId,
      {
        allowInactiveForRecovery: true,
        requireRole: 'NET',
      },
    );
    if (attempt?.status !== 'VERIFYING')
      throw conflict('RECOVERY_ATTEMPT_NOT_ELIGIBLE');
    if (scope.adapterType !== 'ADGUARD_HOME')
      throw conflict('RECOVERY_SCOPE_TARGET_MISMATCH');
    const leaseId = attempt.policyLeaseId;
    // D04: recovery never removes an open class's restrictions.
    await refuseIfLeaseClassroomOpen(tx, leaseId, RECOVERY_CLASSROOM_OPEN);
    const lease = leaseId
      ? await tx.policyLease.findUnique({
          where: { id: leaseId },
          select: { scopeId: true, leaseState: true },
        })
      : null;
    if (
      !leaseId ||
      lease?.scopeId !== scopeId ||
      lease.leaseState !== 'UNRESOLVED'
    )
      throw conflict('RECOVERY_LEASE_NOT_ELIGIBLE');
    // The same invariant initiation required: one effective target, so this
    // lease must be the only active one before the target becomes available.
    const active = await tx.policyLease.findMany({
      where: { leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] } },
      select: { id: true },
      take: 2,
    });
    if (active.length !== 1 || active[0].id !== leaseId)
      throw conflict('RECOVERY_LEASE_REVIEW_REQUIRED');
    const executionId = await this.verification.completedExecution(
      tx,
      attemptId,
      planId,
    );
    const plan = await this.verification.currentPlan(
      tx,
      attemptId,
      scopeId,
      planId,
      target.ownerToken,
    );
    const latest = await this.verification.latestVerification(tx, attemptId);
    const start = latest.start;
    const result = latest.result;
    if (
      !start ||
      result?.action !== 'RECOVERY_VERIFICATION_PASSED' ||
      result.details.result !== 'PASSED' ||
      typeof start.verificationId !== 'string' ||
      [start, result.details].some(
        (d) =>
          d.planId !== planId ||
          d.executionId !== executionId ||
          d.inspectionRevision !== plan.inspectionRevision ||
          d.sequence !== latest.sequence,
      )
    )
      throw conflict('RECOVERY_VERIFICATION_REQUIRED');
    return {
      ownerToken: target.ownerToken,
      selector: scope.networkSelector,
      leaseId,
      executionId,
      verificationId: start.verificationId,
      verificationSequence: latest.sequence,
      plan,
    };
  }

  /**
   * Lock the target for this attempt. A concurrent finalization that already
   * committed has deleted the row; the lock wait then reads the committed
   * attempt, so report that instead of a lost owner.
   */
  private async lockTarget(tx: Prisma.TransactionClient, attemptId: string) {
    try {
      return await this.verification.lockTarget(tx, attemptId);
    } catch (error) {
      const attempt = await tx.policyRecoveryAttempt.findUnique({
        where: { id: attemptId },
        select: { status: true },
      });
      if (attempt?.status === 'COMPLETED')
        throw conflict('RECOVERY_ALREADY_FINALIZED');
      throw error;
    }
  }

  /** After the read: nothing the check proved may have changed. */
  private async recheck(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    before: FinalizationEvidence,
  ): Promise<void> {
    // Name the two most likely concurrent changes before the full check.
    const target = await this.lockTarget(tx, attemptId);
    if (target.ownerToken !== before.ownerToken)
      throw conflict('ADGUARD_TARGET_OWNER_LOST');
    const now = await this.check(
      tx,
      actorId,
      scopeId,
      attemptId,
      before.plan.id,
    );
    if (now.ownerToken !== before.ownerToken)
      throw conflict('ADGUARD_TARGET_OWNER_LOST');
    if (now.leaseId !== before.leaseId)
      throw conflict('RECOVERY_LEASE_NOT_ELIGIBLE');
    if (now.executionId !== before.executionId)
      throw conflict('RECOVERY_PLAN_NOT_CURRENT');
    if (
      now.verificationId !== before.verificationId ||
      now.verificationSequence !== before.verificationSequence
    )
      throw conflict('RECOVERY_VERIFICATION_REQUIRED');
  }

  /** One transaction: every write commits together or not at all. */
  private async commit(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    evidence: FinalizationEvidence,
    comparison: VerificationComparison,
  ) {
    await this.recheck(tx, actorId, scopeId, attemptId, evidence);
    const finalizationId = randomUUID();
    const identity = {
      schemaVersion: 1 as const,
      finalizationId,
      planId: evidence.plan.id,
      executionId: evidence.executionId,
      inspectionRevision: evidence.plan.inspectionRevision,
      verificationId: evidence.verificationId,
      verificationSequence: evidence.verificationSequence,
    };
    const audit = (
      action: RecoveryAuditAction,
      outcome: AuditOutcome,
      extra = {},
    ) =>
      recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actorId,
        scopeId,
        recoveryAttemptId: attemptId,
        action,
        outcome,
        recoveryDetails: { ...identity, ...extra },
      });
    await audit('RECOVERY_FINALIZATION_STARTED', 'REQUESTED');
    // Owner-checked lease transition (the ownership row stays locked).
    await this.ownership.assertRecoveryOwner(
      tx,
      evidence.ownerToken,
      attemptId,
    );
    const lease = await tx.policyLease.updateMany({
      where: { id: evidence.leaseId, scopeId, leaseState: 'UNRESOLVED' },
      data: { leaseState: 'RESTORED' },
    });
    if (lease.count !== 1) throw conflict('RECOVERY_LEASE_NOT_ELIGIBLE');
    const completedAt = new Date();
    const summary = {
      ...identity,
      result: 'RESTORED_AND_RELEASED',
      expectedDigest: comparison.expectedDigest,
      observedDigest: comparison.observedDigest,
      categories: Object.fromEntries(
        VERIFICATION_CATEGORIES.map((c) => [c, comparison.categories[c]]),
      ),
      userRuleCount: comparison.userRuleCount,
      blockedServiceCount: comparison.blockedServiceCount,
    };
    const attempt = await tx.policyRecoveryAttempt.updateMany({
      where: { id: attemptId, status: 'VERIFYING' },
      data: { status: 'COMPLETED', completedAt, verificationSummary: summary },
    });
    if (attempt.count !== 1) throw conflict('RECOVERY_ATTEMPT_NOT_ELIGIBLE');
    await this.ownership.releaseRecovery(tx, evidence.ownerToken, attemptId);
    const event = await audit('RECOVERY_FINALIZATION_COMPLETED', 'CONFIRMED', {
      leaseState: 'RESTORED',
      attemptStatus: 'COMPLETED',
      ownershipReleased: true,
      observedDigest: comparison.observedDigest,
    });
    return {
      attemptId,
      planId: evidence.plan.id,
      executionId: evidence.executionId,
      verificationId: evidence.verificationId,
      finalizationId,
      leaseId: evidence.leaseId,
      status: 'COMPLETED' as const,
      leaseState: 'RESTORED' as const,
      ownershipReleased: true as const,
      completedAt: event.occurredAt.toISOString(),
    };
  }

  /**
   * The fresh check failed: record it and reopen the attempt for a fresh
   * cycle, but only if every precondition still holds; otherwise the changed
   * condition is the result (audited as a rejection) and nothing changes.
   */
  private async fail(
    actorId: string,
    scopeId: string,
    attemptId: string,
    evidence: FinalizationEvidence,
    outcome: VerificationOutcome,
  ): Promise<never> {
    const code =
      outcome.kind === 'READ_FAILED'
        ? outcome.code.replace(
            'RECOVERY_VERIFICATION_',
            'RECOVERY_FINALIZATION_',
          )
        : 'RECOVERY_FINALIZATION_MISMATCH';
    const comparison = outcome.kind === 'COMPARED' ? outcome.comparison : null;
    await this.db.$transaction(async (tx) => {
      await this.recheck(tx, actorId, scopeId, attemptId, evidence);
      await tx.policyRecoveryAttempt.update({
        where: { id: attemptId },
        data: { status: 'INSPECTING' },
      });
      await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actorId,
        scopeId,
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_FINALIZATION_FAILED',
        outcome: 'FAILED',
        recoveryDetails: {
          schemaVersion: 1,
          planId: evidence.plan.id,
          executionId: evidence.executionId,
          inspectionRevision: evidence.plan.inspectionRevision,
          verificationId: evidence.verificationId,
          verificationSequence: evidence.verificationSequence,
          code,
          categories: Object.fromEntries(
            VERIFICATION_CATEGORIES.map((c) => [
              c,
              comparison ? comparison.categories[c] : 'NOT_CHECKED',
            ]),
          ),
          expectedDigest: evidence.plan.expectedDigest,
          ...(comparison
            ? {
                observedDigest: comparison.observedDigest,
                missingEntries: comparison.missingEntries,
                unexpectedEntries: comparison.unexpectedEntries,
              }
            : {}),
          reopenedForInspection: true,
        },
      });
    });
    throw new FinalizationFailedException(code, {
      attemptId,
      planId: evidence.plan.id,
      status: 'INSPECTING',
      differences: comparison?.differences ?? [],
    });
  }
}

/**
 * Finalization refused because the fresh AdGuard check failed. It is already
 * recorded as RECOVERY_FINALIZATION_FAILED, so it is not audited again.
 */
export class FinalizationFailedException extends HttpException {
  constructor(code: string, body: Record<string, unknown>) {
    super(
      { ...body, code },
      code === 'RECOVERY_FINALIZATION_MISMATCH' ? 409 : 503,
    );
  }
}
