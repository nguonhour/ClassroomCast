import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { recordAudit } from '../audit/audit.service';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { ObservedConfiguration } from '@classroomcast/shared';
import { AdGuardClient } from '../../adapters/adguard/adguard.client';
import { AdGuardHealthService } from '../../adapters/adguard/adguard-health.service';
import { AdGuardPolicyAdapter } from '../../adapters/adguard/adguard-policy.adapter';
import { PrismaService } from '../../common/database/prisma.service';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyRecoveryPreflightService } from './policy-recovery-preflight.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { validateObservedConfiguration } from './policy-snapshot.validator';
import { auditRecoveryRejection } from './recovery-audit';
import {
  compareRecoveryConfiguration,
  parseVerificationPlan,
  planBindsAttempt,
  VERIFICATION_CATEGORIES,
  type VerificationComparison,
  type VerificationPlan,
} from './recovery-verification';
import {
  RECOVERY_CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';

type Actor = { id: string; roles: readonly string[] };

const EXECUTION_EVENTS = [
  'RECOVERY_EXECUTION_STARTED',
  'RECOVERY_EXECUTION_COMPLETED',
  'RECOVERY_EXECUTION_FAILED',
];

type ReadFailure =
  | 'RECOVERY_VERIFICATION_AUTH_FAILED'
  | 'RECOVERY_VERIFICATION_UNHEALTHY'
  | 'RECOVERY_VERIFICATION_READ_FAILED';

interface StartedVerification {
  verificationId: string;
  sequence: number;
  executionId: string;
  ownerToken: string;
  selector: string;
  plan: VerificationPlan;
}

export type VerificationOutcome =
  | { kind: 'COMPARED'; comparison: VerificationComparison }
  | { kind: 'READ_FAILED'; code: ReadFailure };

class ReadFailedError extends Error {
  constructor(readonly code: ReadFailure) {
    super(code);
  }
}

const details = (value: Prisma.JsonValue | null | undefined) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Phase 5: read-only verification that AdGuard holds the configuration the
 * executed plan expects. It never writes to AdGuard, never releases ownership
 * and never finalizes the lease or attempt (Phase 6).
 *
 * - Start: one short transaction under the ownership row lock checks the
 *   grant, the recovery owner, that the attempt is VERIFYING and that its
 *   latest execution event is RECOVERY_EXECUTION_COMPLETED for the current
 *   plan. VERIFYING alone is not trusted: an interrupted execution is also
 *   VERIFYING but has only a start event. It records
 *   RECOVERY_VERIFICATION_STARTED with a sequence number taken under the lock.
 * - Read: authentication, health and configuration, with no transaction open.
 * - Finish: one short transaction rechecks owner, grant, plan, execution and
 *   that this verification is still the latest started one, then records
 *   RECOVERY_VERIFICATION_PASSED or RECOVERY_VERIFICATION_FAILED. A failure
 *   returns the attempt to INSPECTING (approved D11 option A): a fresh
 *   inspection, decisions, preflight and execution are needed.
 *
 * An unreachable, unhealthy, unauthenticated or ambiguous AdGuard is a failed
 * verification, never a pass. The target stays UNRESOLVED in every case.
 */
@Injectable()
export class PolicyRecoveryVerificationService {
  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
    private readonly client: AdGuardClient,
    private readonly health: AdGuardHealthService,
    private readonly adapter: AdGuardPolicyAdapter,
    private readonly preflight: PolicyRecoveryPreflightService,
  ) {}

  async verify(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    planId: string,
  ) {
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      const started = await this.start(actor, scopeId, attemptId, planId);
      const outcome = await this.observe(started.selector, started.plan);
      return await this.finish(actor.id, scopeId, attemptId, started, outcome);
    } catch (error) {
      if (!(error instanceof VerificationFailedException))
        await auditRecoveryRejection(this.db, {
          actorId: actor.id,
          scopeId,
          attemptId,
          action: 'RECOVERY_VERIFICATION_REJECTED',
          error,
          planId,
        });
      throw error;
    }
  }

  /** Lock the target and read the owner; every check depends on it. */
  async lockTarget(tx: Prisma.TransactionClient, attemptId: string) {
    const [target] = await tx.$queryRaw<
      { ownerToken: string; recoveryAttemptId: string | null; state: string }[]
    >`
      SELECT owner_token AS "ownerToken", recovery_attempt_id AS "recoveryAttemptId", state
      FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE
    `;
    if (
      !target ||
      target.state !== 'UNRESOLVED' ||
      target.recoveryAttemptId !== attemptId
    )
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    await this.ownership.assertRecoveryOwner(tx, target.ownerToken, attemptId);
    return target;
  }

  /**
   * The attempt's latest execution event must be a completion of the plan
   * being verified, and its start must name the same execution and plan.
   */
  async completedExecution(
    tx: Prisma.TransactionClient,
    attemptId: string,
    planId: string,
  ): Promise<string> {
    const events = await tx.auditEvent.findMany({
      where: { recoveryAttemptId: attemptId, action: { in: EXECUTION_EVENTS } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { action: true, recoveryDetails: true },
    });
    const latest = events[0];
    const completed = details(latest?.recoveryDetails);
    if (
      latest?.action !== 'RECOVERY_EXECUTION_COMPLETED' ||
      typeof completed?.executionId !== 'string'
    )
      throw new ConflictException({
        code: 'RECOVERY_EXECUTION_NOT_COMPLETED',
      });
    const executionId = completed.executionId;
    const forExecution = events.filter(
      (e) => details(e.recoveryDetails)?.executionId === executionId,
    );
    const start = forExecution.find(
      (e) => e.action === 'RECOVERY_EXECUTION_STARTED',
    );
    if (
      !start ||
      forExecution.length !== 2 ||
      completed.planId !== planId ||
      details(start.recoveryDetails)?.planId !== planId
    )
      throw new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
    return executionId;
  }

  async currentPlan(
    tx: Prisma.TransactionClient,
    attemptId: string,
    scopeId: string,
    planId: string,
    ownerToken: string,
  ): Promise<VerificationPlan> {
    const stored = await this.preflight.assertPlanCurrent(
      tx,
      attemptId,
      planId,
      ownerToken,
      'VERIFYING',
    );
    const attempt = await tx.policyRecoveryAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      select: { policyLeaseId: true },
    });
    let plan: VerificationPlan;
    try {
      plan = parseVerificationPlan(stored.plan);
    } catch {
      throw new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
    }
    if (
      plan.id !== planId ||
      !planBindsAttempt(plan, {
        attemptId,
        scopeId,
        policyLeaseId: attempt.policyLeaseId,
      })
    )
      throw new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
    return plan;
  }

  async latestSequence(
    tx: Prisma.TransactionClient,
    attemptId: string,
  ): Promise<number> {
    const starts = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_VERIFICATION_STARTED',
      },
      select: { recoveryDetails: true },
    });
    return Math.max(
      0,
      ...starts.map(({ recoveryDetails }) => {
        const value = details(recoveryDetails)?.sequence;
        return typeof value === 'number' && Number.isSafeInteger(value)
          ? value
          : Number.MAX_SAFE_INTEGER;
      }),
    );
  }

  /**
   * The verification holding the highest sequence number, with its recorded
   * result if it has one. Ordering never relies on timestamps: the sequence
   * is taken under the ownership row lock when a verification starts.
   */
  async latestVerification(
    tx: Prisma.TransactionClient,
    attemptId: string,
  ): Promise<{
    sequence: number;
    start: Record<string, unknown> | null;
    result: {
      action: string;
      details: Record<string, unknown>;
    } | null;
  }> {
    const events = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: {
          in: [
            'RECOVERY_VERIFICATION_STARTED',
            'RECOVERY_VERIFICATION_PASSED',
            'RECOVERY_VERIFICATION_FAILED',
          ],
        },
      },
      select: { action: true, recoveryDetails: true },
    });
    const sequence = await this.latestSequence(tx, attemptId);
    const atSequence = events.filter(
      (e) => details(e.recoveryDetails)?.sequence === sequence,
    );
    const starts = atSequence.filter(
      (e) => e.action === 'RECOVERY_VERIFICATION_STARTED',
    );
    const start =
      starts.length === 1 ? details(starts[0].recoveryDetails) : null;
    const results = atSequence.filter(
      (e) =>
        e.action !== 'RECOVERY_VERIFICATION_STARTED' &&
        start !== null &&
        details(e.recoveryDetails)?.verificationId === start.verificationId,
    );
    return {
      sequence,
      start,
      result:
        results.length === 1
          ? {
              action: results[0].action,
              details: details(results[0].recoveryDetails) ?? {},
            }
          : null,
    };
  }

  /** Short transaction: check the execution state and record the start. */
  private start(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    planId: string,
  ): Promise<StartedVerification> {
    return this.db.$transaction(async (tx) => {
      const target = await this.lockTarget(tx, attemptId);
      const scope = await this.leases.lockAndAuthorizeScope(
        tx,
        actor.id,
        scopeId,
        { allowInactiveForRecovery: true, requireRole: 'NET' },
      );
      const attempt = await tx.policyRecoveryAttempt.findFirst({
        where: { id: attemptId, scopeId, targetKey: ADGUARD_MVP_TARGET },
        select: { status: true, policyLeaseId: true },
      });
      // D04: recovery never removes an open class's restrictions.
      await refuseIfLeaseClassroomOpen(
        tx,
        attempt?.policyLeaseId,
        RECOVERY_CLASSROOM_OPEN,
      );
      if (attempt?.status !== 'VERIFYING')
        throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
      if (scope.adapterType !== 'ADGUARD_HOME')
        throw new ConflictException({ code: 'RECOVERY_SCOPE_TARGET_MISMATCH' });
      const executionId = await this.completedExecution(tx, attemptId, planId);
      const plan = await this.currentPlan(
        tx,
        attemptId,
        scopeId,
        planId,
        target.ownerToken,
      );
      const sequence = (await this.latestSequence(tx, attemptId)) + 1;
      if (!Number.isSafeInteger(sequence))
        throw new ConflictException({
          code: 'RECOVERY_VERIFICATION_CONCURRENT',
        });
      const verificationId = randomUUID();
      await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actor.id,
        scopeId,
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_VERIFICATION_STARTED',
        outcome: 'REQUESTED',
        recoveryDetails: {
          schemaVersion: 1,
          verificationId,
          sequence,
          executionId,
          planId,
          inspectionRevision: plan.inspectionRevision,
        },
      });
      return {
        verificationId,
        sequence,
        executionId,
        ownerToken: target.ownerToken,
        selector: scope.networkSelector,
        plan,
      };
    });
  }

  /** Read-only AdGuard access, no transaction open. Failures never pass. */
  async observe(
    selector: string,
    plan: VerificationPlan,
  ): Promise<VerificationOutcome> {
    try {
      const live = await this.readLive(selector);
      return {
        kind: 'COMPARED',
        comparison: compareRecoveryConfiguration(live, plan),
      };
    } catch (error) {
      return {
        kind: 'READ_FAILED',
        code:
          error instanceof ReadFailedError
            ? error.code
            : 'RECOVERY_VERIFICATION_READ_FAILED',
      };
    }
  }

  private async readLive(selector: string): Promise<ObservedConfiguration> {
    try {
      await this.client.verifyManagementAuthentication();
    } catch {
      throw new ReadFailedError('RECOVERY_VERIFICATION_AUTH_FAILED');
    }
    let healthy = false;
    try {
      healthy = (await this.health.check()).status === 'up';
    } catch {
      healthy = false;
    }
    if (!healthy) throw new ReadFailedError('RECOVERY_VERIFICATION_UNHEALTHY');
    try {
      return validateObservedConfiguration(
        await this.adapter.readBaseline(selector),
      );
    } catch {
      throw new ReadFailedError('RECOVERY_VERIFICATION_READ_FAILED');
    }
  }

  /**
   * Short transaction: recheck everything the start checked, require this to
   * be the latest started verification, and record the result atomically with
   * any state change. If a check fails, nothing is recorded as a result.
   */
  private async finish(
    actorId: string,
    scopeId: string,
    attemptId: string,
    started: StartedVerification,
    outcome: VerificationOutcome,
  ) {
    const passed = outcome.kind === 'COMPARED' && outcome.comparison.passed;
    const recorded = await this.db.$transaction(async (tx) => {
      const target = await this.lockTarget(tx, attemptId);
      if (target.ownerToken !== started.ownerToken)
        throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
      await this.leases.lockAndAuthorizeScope(tx, actorId, scopeId, {
        allowInactiveForRecovery: true,
        requireRole: 'NET',
      });
      const attempt = await tx.policyRecoveryAttempt.findUnique({
        where: { id: attemptId },
        select: { status: true },
      });
      if (attempt?.status !== 'VERIFYING')
        throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
      const executionId = await this.completedExecution(
        tx,
        attemptId,
        started.plan.id,
      );
      if (executionId !== started.executionId)
        throw new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
      await this.currentPlan(
        tx,
        attemptId,
        scopeId,
        started.plan.id,
        started.ownerToken,
      );
      if ((await this.latestSequence(tx, attemptId)) !== started.sequence)
        throw new ConflictException({
          code: 'RECOVERY_VERIFICATION_CONCURRENT',
        });
      if (!passed)
        await tx.policyRecoveryAttempt.update({
          where: { id: attemptId },
          data: { status: 'INSPECTING' },
        });
      const code = passed
        ? null
        : outcome.kind === 'READ_FAILED'
          ? outcome.code
          : 'RECOVERY_VERIFICATION_MISMATCH';
      const comparison =
        outcome.kind === 'COMPARED' ? outcome.comparison : null;
      const event = await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actorId,
        scopeId,
        recoveryAttemptId: attemptId,
        action: passed
          ? 'RECOVERY_VERIFICATION_PASSED'
          : 'RECOVERY_VERIFICATION_FAILED',
        outcome: passed ? 'CONFIRMED' : 'FAILED',
        recoveryDetails: {
          schemaVersion: 1,
          verificationId: started.verificationId,
          sequence: started.sequence,
          executionId: started.executionId,
          planId: started.plan.id,
          inspectionRevision: started.plan.inspectionRevision,
          result: passed ? 'PASSED' : 'FAILED',
          ...(code ? { code } : {}),
          // Categories are NOT_CHECKED when AdGuard could not be read.
          categories: Object.fromEntries(
            VERIFICATION_CATEGORIES.map((c) => [
              c,
              comparison ? comparison.categories[c] : 'NOT_CHECKED',
            ]),
          ),
          expectedDigest: started.plan.expectedDigest,
          ...(comparison
            ? {
                observedDigest: comparison.observedDigest,
                missingEntries: comparison.missingEntries,
                unexpectedEntries: comparison.unexpectedEntries,
                userRuleCount: comparison.userRuleCount,
                blockedServiceCount: comparison.blockedServiceCount,
              }
            : {}),
          reopenedForInspection: !passed,
        },
      });
      return { code, comparison, verifiedAt: event.occurredAt.toISOString() };
    });
    const result = {
      attemptId,
      planId: started.plan.id,
      executionId: started.executionId,
      verificationId: started.verificationId,
      inspectionRevision: started.plan.inspectionRevision,
      verifiedAt: recorded.verifiedAt,
      differences: recorded.comparison?.differences ?? [],
    };
    if (passed)
      return {
        ...result,
        status: 'VERIFYING' as const,
        result: 'VERIFIED_AWAITING_FINALIZATION' as const,
      };
    throw new VerificationFailedException(
      recorded.code ?? 'RECOVERY_VERIFICATION_MISMATCH',
      { ...result, status: 'INSPECTING' as const },
    );
  }
}

/**
 * A completed verification that did not pass. It is already recorded as
 * RECOVERY_VERIFICATION_FAILED, so it is not audited again as a rejection.
 * A mismatch is a conflict; an unreadable AdGuard is unavailable.
 */
export class VerificationFailedException extends HttpException {
  constructor(code: string, body: Record<string, unknown>) {
    super(
      { ...body, code },
      code === 'RECOVERY_VERIFICATION_MISMATCH' ? 409 : 503,
    );
  }
}
