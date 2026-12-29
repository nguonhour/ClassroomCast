import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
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
import { WORKER_INSTANCE_ID } from './worker-instance';
import { auditRecoveryRejection, rejectionCode } from './recovery-audit';
import {
  ExecutionStartingStateChangedError,
  parseStoredPlan,
  planRecoveryWrites,
  type RecoveryWrites,
  type StoredExecutionPlan,
} from './recovery-execution-plan';
import {
  RECOVERY_CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';

type Actor = { id: string; roles: readonly string[] };

/** Where execution stopped; recorded so an operator knows what AdGuard may hold. */
type Stage = 'REVALIDATION' | 'RULE_WRITE' | 'SERVICE_WRITE' | 'FINALIZE';

const EXECUTION_EVENTS = [
  'RECOVERY_EXECUTION_STARTED',
  'RECOVERY_EXECUTION_COMPLETED',
  'RECOVERY_EXECUTION_FAILED',
];

interface StartedExecution {
  executionId: string;
  ownerToken: string;
  selector: string;
  plan: StoredExecutionPlan;
}

/**
 * Phase 4B: executes the approved removals of one current recovery plan.
 *
 * Lifecycle (approved D11 option A and D27 option A, recovery-specific):
 * - Start: one short transaction under the ownership row lock checks the
 *   owner, grant, attempt, current plan and that the plan never ran, then
 *   moves the attempt AWAITING_OPERATOR_DECISIONS -> VERIFYING and records
 *   RECOVERY_EXECUTION_STARTED. VERIFYING durably blocks inspection,
 *   decisions, preflight and any second execution.
 * - Revalidate: authentication, health and a live read outside any
 *   transaction; the live state must equal the plan's starting state. A short
 *   transaction then rechecks grant, owner, plan and execution identity.
 * - Write: at most one rule write and one blocked-service write, derived from
 *   the live lists minus the approved removals. No retries.
 * - Success: RECOVERY_EXECUTION_COMPLETED; the attempt stays VERIFYING for the
 *   separate verification phase. Nothing is released or marked restored.
 * - Failure: RECOVERY_EXECUTION_FAILED with a fixed code; the attempt returns
 *   to INSPECTING, so a fresh inspection, decisions and preflight are needed.
 * - Crash: no worker survives to record a result, so the attempt stays
 *   VERIFYING with only a start event. Nothing resumes it automatically.
 *
 * The target ownership row is never changed here and stays UNRESOLVED.
 * Lease `expiresAt` is deliberately not consulted.
 */
@Injectable()
export class PolicyRecoveryExecutionService {
  /** Recorded with each start; a fence or supersession refuses this process. */
  protected readonly workerInstanceId: string = WORKER_INSTANCE_ID;

  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
    private readonly client: AdGuardClient,
    private readonly health: AdGuardHealthService,
    private readonly adapter: AdGuardPolicyAdapter,
    private readonly preflight: PolicyRecoveryPreflightService,
  ) {}

  async execute(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    planId: string,
  ) {
    let started: StartedExecution;
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      started = await this.start(actor, scopeId, attemptId, planId);
    } catch (error) {
      await auditRecoveryRejection(this.db, {
        actorId: actor.id,
        scopeId,
        attemptId,
        action: 'RECOVERY_EXECUTION_REJECTED',
        error,
        planId,
      });
      throw error;
    }
    return this.run(actor, scopeId, attemptId, started);
  }

  private async run(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    started: StartedExecution,
  ) {
    let stage: Stage = 'REVALIDATION';
    let rulesWritten = false;
    try {
      const live = await this.readLive(started.selector);
      let writes: RecoveryWrites;
      try {
        writes = planRecoveryWrites(live, started.plan);
      } catch (error) {
        throw new ConflictException({
          code:
            error instanceof ExecutionStartingStateChangedError
              ? 'RECOVERY_EXECUTION_STATE_CHANGED'
              : 'RECOVERY_EXECUTION_PLAN_UNSAFE',
        });
      }
      await this.db.$transaction((tx) =>
        this.revalidate(tx, actor.id, scopeId, attemptId, started),
      );
      // From here AdGuard may change. Any error is an uncertain result.
      if (writes.userRules) {
        stage = 'RULE_WRITE';
        await this.client.setFilteringRules(writes.userRules);
        rulesWritten = true;
      }
      if (writes.blockedServices) {
        stage = 'SERVICE_WRITE';
        await this.client.updateBlockedServices(
          writes.blockedServices.ids,
          writes.blockedServices.schedule,
        );
      }
      stage = 'FINALIZE';
      return await this.complete(actor.id, scopeId, attemptId, started, writes);
    } catch (error) {
      const uncertain = stage !== 'REVALIDATION';
      const code =
        stage === 'RULE_WRITE' || stage === 'SERVICE_WRITE'
          ? 'RECOVERY_EXECUTION_WRITE_UNCERTAIN'
          : rejectionCode(error).code;
      await this.fail(actor.id, scopeId, attemptId, started, {
        stage,
        code,
        adguardMayHaveChanged: uncertain,
        rulesWritten,
      });
      if (error instanceof HttpException && !uncertain) throw error;
      throw new ServiceUnavailableException({ code });
    }
  }

  /** Short transaction: claim the plan for one execution, durably. */
  private start(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    planId: string,
  ): Promise<StartedExecution> {
    return this.db.$transaction(async (tx) => {
      const [target] = await tx.$queryRaw<
        {
          ownerToken: string;
          recoveryAttemptId: string | null;
          state: string;
        }[]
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
      await this.ownership.assertRecoveryOwner(
        tx,
        target.ownerToken,
        attemptId,
      );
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
      if (!attempt)
        throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
      // D04: recovery never removes an open class's restrictions. Checked
      // before execution starts and before any AdGuard request.
      await refuseIfLeaseClassroomOpen(
        tx,
        attempt.policyLeaseId,
        RECOVERY_CLASSROOM_OPEN,
      );
      if (attempt.status === 'VERIFYING')
        throw new ConflictException({
          code: 'RECOVERY_EXECUTION_IN_PROGRESS_OR_DONE',
        });
      if (attempt.status !== 'AWAITING_OPERATOR_DECISIONS')
        throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
      if (scope.adapterType !== 'ADGUARD_HOME')
        throw new ConflictException({ code: 'RECOVERY_SCOPE_TARGET_MISMATCH' });
      const stored = await this.preflight.assertPlanCurrent(
        tx,
        attemptId,
        planId,
        target.ownerToken,
      );
      let plan: StoredExecutionPlan;
      try {
        plan = parseStoredPlan(stored.plan);
      } catch {
        throw new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
      }
      if (
        plan.id !== planId ||
        plan.attemptId !== attemptId ||
        plan.scopeId !== scopeId
      )
        throw new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
      const previous = await tx.auditEvent.findMany({
        where: {
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_EXECUTION_STARTED',
        },
        select: { recoveryDetails: true },
      });
      if (
        previous.some(
          ({ recoveryDetails }) =>
            recoveryDetails &&
            typeof recoveryDetails === 'object' &&
            !Array.isArray(recoveryDetails) &&
            recoveryDetails.planId === planId,
        )
      )
        throw new ConflictException({
          code: 'RECOVERY_PLAN_ALREADY_EXECUTED',
        });
      const executionId = randomUUID();
      await tx.policyRecoveryAttempt.update({
        where: { id: attemptId },
        data: { status: 'VERIFYING' },
      });
      await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actor.id,
        scopeId,
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_EXECUTION_STARTED',
        outcome: 'REQUESTED',
        recoveryDetails: {
          schemaVersion: 1,
          executionId,
          planId,
          inspectionRevision: plan.inspectionRevision,
          workerInstanceId: this.workerInstanceId,
          ruleRemovalCount: plan.removals.filter((r) => r.kind === 'USER_RULE')
            .length,
          serviceRemovalCount: plan.removals.filter(
            (r) => r.kind === 'BLOCKED_SERVICE',
          ).length,
        },
      });
      return {
        executionId,
        ownerToken: target.ownerToken,
        selector: scope.networkSelector,
        plan,
      };
    });
  }

  /** Authentication, health and configuration read; no transaction is open. */
  private async readLive(selector: string): Promise<ObservedConfiguration> {
    try {
      await this.client.verifyManagementAuthentication();
      if ((await this.health.check()).status !== 'up')
        throw new Error('unhealthy');
      return validateObservedConfiguration(
        await this.adapter.readBaseline(selector),
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'RECOVERY_EXECUTION_READ_FAILED',
      });
    }
  }

  /** Immediately before writing: grant, owner, plan and execution identity. */
  private async revalidate(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    started: StartedExecution,
  ): Promise<void> {
    await this.ownership.assertRecoveryOwner(tx, started.ownerToken, attemptId);
    await this.leases.lockAndAuthorizeScope(tx, actorId, scopeId, {
      allowInactiveForRecovery: true,
      requireRole: 'NET',
    });
    await this.preflight.assertPlanCurrent(
      tx,
      attemptId,
      started.plan.id,
      started.ownerToken,
      'VERIFYING',
    );
    await this.assertLatestExecution(tx, attemptId, started.executionId);
  }

  /** This execution's start must be the attempt's latest execution event. */
  private async assertLatestExecution(
    tx: Prisma.TransactionClient,
    attemptId: string,
    executionId: string,
  ): Promise<void> {
    const latest = await tx.auditEvent.findFirst({
      where: { recoveryAttemptId: attemptId, action: { in: EXECUTION_EVENTS } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { action: true, recoveryDetails: true },
    });
    const details = latest?.recoveryDetails;
    if (
      latest?.action !== 'RECOVERY_EXECUTION_STARTED' ||
      !details ||
      typeof details !== 'object' ||
      Array.isArray(details) ||
      details.executionId !== executionId
    )
      throw new ConflictException({ code: 'RECOVERY_EXECUTION_NOT_CURRENT' });
  }

  private complete(
    actorId: string,
    scopeId: string,
    attemptId: string,
    started: StartedExecution,
    writes: RecoveryWrites,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.ownership.assertRecoveryOwner(
        tx,
        started.ownerToken,
        attemptId,
      );
      await this.assertLatestExecution(tx, attemptId, started.executionId);
      // Authority is rechecked at commit. If it was lost during the writes,
      // the run fails as uncertain and needs a fence and a fresh cycle.
      await this.leases.lockAndAuthorizeScope(tx, actorId, scopeId, {
        allowInactiveForRecovery: true,
        requireRole: 'NET',
      });
      const event = await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actorId,
        scopeId,
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_EXECUTION_COMPLETED',
        outcome: 'CONFIRMED',
        recoveryDetails: {
          schemaVersion: 1,
          executionId: started.executionId,
          planId: started.plan.id,
          inspectionRevision: started.plan.inspectionRevision,
          ruleRemovals: writes.ruleRemovals,
          serviceRemovals: writes.serviceRemovals,
          rulesWritten: writes.userRules !== null,
          servicesWritten: writes.blockedServices !== null,
        },
      });
      return {
        attemptId,
        planId: started.plan.id,
        executionId: started.executionId,
        status: 'VERIFYING' as const,
        result: 'EXECUTED_AWAITING_VERIFICATION' as const,
        ruleRemovals: writes.ruleRemovals,
        serviceRemovals: writes.serviceRemovals,
        completedAt: event.occurredAt.toISOString(),
      };
    });
  }

  /**
   * Record the failure and reopen the attempt for a fresh inspection. If the
   * recovery owner is no longer current, record the failure without changing
   * any state. If recording fails, the attempt stays VERIFYING (blocked).
   */
  private async fail(
    actorId: string,
    scopeId: string,
    attemptId: string,
    started: StartedExecution,
    result: {
      stage: Stage;
      code: string;
      adguardMayHaveChanged: boolean;
      rulesWritten: boolean;
    },
  ): Promise<void> {
    try {
      await this.db.$transaction(async (tx) => {
        let reopened = false;
        const [target] = await tx.$queryRaw<
          {
            ownerToken: string;
            recoveryAttemptId: string | null;
            state: string;
          }[]
        >`
          SELECT owner_token AS "ownerToken", recovery_attempt_id AS "recoveryAttemptId", state
          FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE
        `;
        const attempt = await tx.policyRecoveryAttempt.findUnique({
          where: { id: attemptId },
          select: { status: true },
        });
        const latest = await tx.auditEvent.findFirst({
          where: {
            recoveryAttemptId: attemptId,
            action: { in: EXECUTION_EVENTS },
          },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          select: { recoveryDetails: true },
        });
        if (
          target?.state === 'UNRESOLVED' &&
          target.ownerToken === started.ownerToken &&
          target.recoveryAttemptId === attemptId &&
          attempt?.status === 'VERIFYING' &&
          (latest?.recoveryDetails as Record<string, unknown> | null)
            ?.executionId === started.executionId
        ) {
          await tx.policyRecoveryAttempt.update({
            where: { id: attemptId },
            data: { status: 'INSPECTING' },
          });
          reopened = true;
        }
        await recordAudit(tx, {
          actorKind: 'USER',
          actorUserId: actorId,
          scopeId,
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_EXECUTION_FAILED',
          outcome: result.adguardMayHaveChanged ? 'UNRESOLVED' : 'FAILED',
          recoveryDetails: {
            schemaVersion: 1,
            executionId: started.executionId,
            planId: started.plan.id,
            code: result.code,
            stage: result.stage,
            adguardMayHaveChanged: result.adguardMayHaveChanged,
            rulesWritten: result.rulesWritten,
            reopenedForInspection: reopened,
          },
        });
      });
    } catch {
      // Leave the attempt VERIFYING: blocked, never retried or resumed.
    }
  }
}
