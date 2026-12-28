import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { recordAudit } from '../audit/audit.service';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import {
  ACTIVE_POLICY_LEASE_STATES,
  PolicyLeaseService,
} from './policy-lease.service';
import type { RecoveryAttestations } from './policy-recovery.service';
import { ownerTokenDigest } from './policy-recovery-preflight.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { WORKER_INSTANCE_ID } from './worker-instance';

type Actor = { id: string; roles: readonly string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Classroom states in which the class may still rely on the policy: it has
 * not started closing. Takeover is refused for these.
 */
const ACTIVE_CLASSROOM_STATES: readonly string[] = ['CREATED', 'OPEN'];

/**
 * Classroom states takeover accepts. ENDING only ever leads to ENDED (no
 * transition reopens a closing class), and a closing class keeps ENDING while
 * its lease is unrestored, so an orphaned target of a closing class must be
 * recoverable before the class can reach ENDED (B1, approved 28 December 2026).
 */
const CLOSING_CLASSROOM_STATES = ['ENDING', 'ENDED'] as const;
type ClosingClassroomState = (typeof CLOSING_CLASSROOM_STATES)[number];

export const TARGET_TAKEN_OVER_EVENT = 'POLICY_TARGET_TAKEN_OVER';
export const TARGET_TAKEOVER_REJECTED_EVENT = 'POLICY_TARGET_TAKEOVER_REJECTED';

export interface TargetTakeoverInput extends RecoveryAttestations {
  /** Every previous API worker was stopped before AdGuard was stopped and restarted. */
  workersStoppedBeforeAdguardRestart: boolean;
  /** The lease's classroom no longer relies on the policy that recovery will remove. */
  classroomNoLongerRelyingOnPolicy: boolean;
  reason: string;
}

/**
 * Supervised takeover of an orphaned ACTIVE target left by an ordinary
 * APPLY/RESTORE/RECONCILE process that stopped before releasing or
 * quarantining it. The durable ownership row does not name its operation, so
 * the takeover quarantines conservatively: in one transaction it moves the
 * only active-state lease and its PENDING operations to UNRESOLVED, creates
 * an INSPECTING recovery attempt bound to that lease, and replaces the ACTIVE
 * row by an UNRESOLVED one under a new token bound to the attempt. It never
 * releases the target; only Phase 6 finalization does. There is no time-based
 * takeover: the operator attests that every previous API worker stopped
 * before AdGuard was stopped and restarted, so no request sent by the old
 * owner can still be applied, and that the lease's classroom no longer relies
 * on the policy. The database cannot prove either; the attestations are
 * recorded as durable evidence.
 */
@Injectable()
export class PolicyTargetTakeoverService {
  protected readonly workerInstanceId: string = WORKER_INSTANCE_ID;

  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  async takeOver(actor: Actor, scopeId: string, input: TargetTakeoverInput) {
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      if (
        input.previousWorkersStopped !== true ||
        input.adguardStoppedAndRestarted !== true ||
        input.workersStoppedBeforeAdguardRestart !== true
      )
        throw new BadRequestException({
          code: 'RECOVERY_ATTESTATIONS_REQUIRED',
        });
      if (input.classroomNoLongerRelyingOnPolicy !== true)
        throw new BadRequestException({
          code: 'TARGET_TAKEOVER_CONFIRMATION_REQUIRED',
        });
      const reason =
        typeof input.reason === 'string' ? input.reason.trim() : '';
      if (reason.length < 1 || reason.length > 500)
        throw new BadRequestException({ code: 'RECOVERY_REASON_REQUIRED' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      return await this.db.$transaction((tx) =>
        this.run(tx, actor.id, scopeId, reason),
      );
    } catch (error) {
      await this.auditRejection(actor.id, scopeId);
      throw error;
    }
  }

  private async run(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    reason: string,
  ) {
    // Lock order matches the ordinary path: ownership row, then scope.
    const [target] = await tx.$queryRaw<
      {
        ownerToken: string;
        state: string;
        recoveryAttemptId: string | null;
        createdAt: Date;
      }[]
    >`
      SELECT owner_token AS "ownerToken", state,
             recovery_attempt_id AS "recoveryAttemptId", created_at AS "createdAt"
      FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE
    `;
    if (
      !target ||
      target.state !== 'ACTIVE' ||
      target.recoveryAttemptId !== null
    )
      throw new ConflictException({ code: 'TARGET_TAKEOVER_NOT_APPLICABLE' });
    // This process is still running the operation that holds the token.
    if (this.ownership.holds(target.ownerToken))
      throw new ConflictException({ code: 'TARGET_OWNER_MAY_BE_RUNNING' });
    const scope = await this.leases.lockAndAuthorizeScope(
      tx,
      actorId,
      scopeId,
      {
        allowInactiveForRecovery: true,
        requireRole: 'NET',
      },
    );
    if (scope.adapterType !== 'ADGUARD_HOME')
      throw new ConflictException({ code: 'RECOVERY_SCOPE_TARGET_MISMATCH' });
    // One effective target: never guess between leases, never cross scopes.
    // Zero leases (an orphan from before any lease commit, or after a
    // committed restore) and several leases both need review, not takeover.
    const active = await tx.policyLease.findMany({
      where: { leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] } },
      select: {
        id: true,
        scopeId: true,
        leaseState: true,
        classroomSessionId: true,
      },
      take: 2,
    });
    if (active.length !== 1 || active[0].scopeId !== scopeId)
      throw new ConflictException({ code: 'RECOVERY_LEASE_REVIEW_REQUIRED' });
    const lease = active[0];
    const classroomState = await this.lockClosingClassroom(tx, lease);
    const now = new Date();
    // completed_at here means ordinary processing ended, not that AdGuard
    // applied the operation: the result is UNRESOLVED.
    const pending = await tx.policyOperation.findMany({
      where: { policyLeaseId: lease.id, resultState: 'PENDING' },
      select: { id: true, operationId: true, action: true },
      orderBy: { requestedAt: 'asc' },
    });
    if (pending.length > 0)
      await tx.policyOperation.updateMany({
        where: {
          id: { in: pending.map((op) => op.id) },
          resultState: 'PENDING',
        },
        data: { resultState: 'UNRESOLVED', completedAt: now, verifiedAt: null },
      });
    await tx.policyLease.update({
      where: { id: lease.id },
      data: { leaseState: 'UNRESOLVED' },
    });
    const attempt = await tx.policyRecoveryAttempt.create({
      data: {
        targetKey: ADGUARD_MVP_TARGET,
        scopeId,
        policyLeaseId: lease.id,
        initiatedByUserId: actorId,
        status: 'INSPECTING',
        workersStoppedAttestedAt: now,
        adguardRestartAttestedAt: now,
      },
    });
    const nextToken = await this.ownership.takeOverOrphan(
      tx,
      target.ownerToken,
      attempt.id,
    );
    const evidence = {
      schemaVersion: 1 as const,
      reason,
      previousWorkersStopped: true,
      adguardStoppedAndRestarted: true,
      workersStoppedBeforeAdguardRestart: true,
      classroomNoLongerRelyingOnPolicy: true,
      policyLeaseId: lease.id,
      classroomSessionId: lease.classroomSessionId,
      classroomStateAtTakeover: classroomState,
      previousLeaseState: lease.leaseState,
      quarantinedOperations: pending.map((op) => ({
        id: op.id,
        action: op.action,
      })),
      previousOwnerTokenDigest: ownerTokenDigest(target.ownerToken),
      newOwnerTokenDigest: ownerTokenDigest(nextToken),
      ownershipAcquiredAt: target.createdAt.toISOString(),
      workerInstanceId: this.workerInstanceId,
    };
    const event = await recordAudit(tx, {
      actorKind: 'USER',
      actorUserId: actorId,
      scopeId,
      classroomSessionId: lease.classroomSessionId,
      recoveryAttemptId: attempt.id,
      action: TARGET_TAKEN_OVER_EVENT,
      outcome: 'CONFIRMED',
      recoveryDetails: evidence,
    });
    await recordAudit(tx, {
      actorKind: 'USER',
      actorUserId: actorId,
      scopeId,
      recoveryAttemptId: attempt.id,
      action: 'RECOVERY_INITIATED',
      outcome: 'CONFIRMED',
      recoveryDetails: {
        schemaVersion: 1,
        previousWorkersStopped: true,
        adguardStoppedAndRestarted: true,
        ownershipAcquired: true,
        takeover: true,
      },
    });
    return {
      attemptId: attempt.id,
      targetKey: ADGUARD_MVP_TARGET,
      scopeId,
      status: 'INSPECTING' as const,
      targetState: 'UNRESOLVED' as const,
      policyLeaseId: lease.id,
      previousLeaseState: lease.leaseState,
      quarantinedOperationIds: pending.map((op) => op.id),
      takenOverAt: event.occurredAt.toISOString(),
    };
  }

  /**
   * The operator's confirmation is not enough on its own: the lease's
   * classroom must be persisted as closing (ENDING or ENDED). Neither state
   * leads back to CREATED or OPEN.
   * The row is locked FOR SHARE (after the ownership row and scope, which no
   * classroom transaction takes), so a concurrent classroom transition either
   * commits first and is seen here, or waits until the takeover commits.
   * CREATED and OPEN classrooms may still rely on the policy; a missing
   * classroom, one on another scope, or an unrecognised state cannot be
   * established as closing. All are refused before any write.
   */
  private async lockClosingClassroom(
    tx: Prisma.TransactionClient,
    lease: { classroomSessionId: string; scopeId: string },
  ): Promise<ClosingClassroomState> {
    const [classroom] = await tx.$queryRaw<
      { state: string; scopeId: string }[]
    >`
      SELECT classroom_state AS state, scope_id AS "scopeId"
      FROM classroom_sessions WHERE id = ${lease.classroomSessionId}::uuid FOR SHARE
    `;
    if (!classroom || classroom.scopeId !== lease.scopeId)
      throw new ConflictException({
        code: 'TARGET_TAKEOVER_CLASSROOM_UNVERIFIED',
      });
    const closing = CLOSING_CLASSROOM_STATES.find(
      (state) => state === classroom.state,
    );
    if (closing) return closing;
    if (ACTIVE_CLASSROOM_STATES.includes(classroom.state))
      throw new ConflictException({
        code: 'TARGET_TAKEOVER_CLASSROOM_ACTIVE',
      });
    throw new ConflictException({
      code: 'TARGET_TAKEOVER_CLASSROOM_UNVERIFIED',
    });
  }

  /**
   * Best effort, outside the rolled-back transaction. No attempt exists, and
   * recovery details require one, so only the actor, scope and outcome are
   * recorded; never written for a scope that does not exist.
   */
  private async auditRejection(actorId: string, scopeId: string) {
    if (!UUID.test(scopeId)) return;
    try {
      const scope = await this.db.enforcementScope.findUnique({
        where: { id: scopeId },
        select: { id: true },
      });
      if (!scope) return;
      await recordAudit(this.db, {
        actorKind: 'USER',
        actorUserId: actorId,
        scopeId,
        action: TARGET_TAKEOVER_REJECTED_EVENT,
        outcome: 'FAILED',
      });
    } catch {
      // The original rejection is the result.
    }
  }
}
