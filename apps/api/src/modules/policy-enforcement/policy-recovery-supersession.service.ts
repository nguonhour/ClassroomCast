import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { recordAudit } from '../audit/audit.service';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { PolicyLeaseService } from './policy-lease.service';
import { ownerTokenDigest } from './policy-recovery-preflight.service';
import type { RecoveryAttestations } from './policy-recovery.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { auditRecoveryRejection } from './recovery-audit';
import { WORKER_INSTANCE_ID } from './worker-instance';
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

const details = (value: Prisma.JsonValue | null | undefined) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export interface SupersessionInput extends RecoveryAttestations {
  reason: string;
}

/**
 * H3 case 1: supervised supersession of a recovery attempt blocked in
 * VERIFYING because its execution was interrupted (only a start event) or
 * failed without reopening. Nothing is released and nothing is inferred from
 * age: a NET operator with the exact-scope grant attests that every API
 * worker able to send AdGuard requests stopped and that AdGuard was stopped
 * and restarted, and gives a reason. In one transaction the attempt becomes
 * SUPERSEDED and the target returns to UNRESOLVED with no recovery attempt
 * and a rotated owner token. A new attested initiation is then required.
 * An attempt whose latest execution completed is not blocked and is refused.
 */
@Injectable()
export class PolicyRecoverySupersessionService {
  protected readonly workerInstanceId: string = WORKER_INSTANCE_ID;

  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  async supersede(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    input: SupersessionInput,
  ) {
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      if (
        input.previousWorkersStopped !== true ||
        input.adguardStoppedAndRestarted !== true
      )
        throw new BadRequestException({
          code: 'RECOVERY_ATTESTATIONS_REQUIRED',
        });
      const reason =
        typeof input.reason === 'string' ? input.reason.trim() : '';
      if (reason.length < 1 || reason.length > 500)
        throw new BadRequestException({ code: 'RECOVERY_REASON_REQUIRED' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      return await this.db.$transaction((tx) =>
        this.run(tx, actor.id, scopeId, attemptId, reason),
      );
    } catch (error) {
      await auditRecoveryRejection(this.db, {
        actorId: actor.id,
        scopeId,
        attemptId,
        action: 'RECOVERY_SUPERSESSION_REJECTED',
        error,
      });
      throw error;
    }
  }

  private async run(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    reason: string,
  ) {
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
    await this.leases.lockAndAuthorizeScope(tx, actorId, scopeId, {
      allowInactiveForRecovery: true,
      requireRole: 'NET',
    });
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
    const latest = await tx.auditEvent.findFirst({
      where: { recoveryAttemptId: attemptId, action: { in: EXECUTION_EVENTS } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { action: true, recoveryDetails: true },
    });
    if (!latest || latest.action === 'RECOVERY_EXECUTION_COMPLETED')
      throw new ConflictException({ code: 'RECOVERY_NOT_BLOCKED' });
    const latestDetails = details(latest.recoveryDetails);
    const executionId =
      typeof latestDetails?.executionId === 'string'
        ? latestDetails.executionId
        : null;
    const start = executionId
      ? await tx.auditEvent.findFirst({
          where: {
            recoveryAttemptId: attemptId,
            action: 'RECOVERY_EXECUTION_STARTED',
            recoveryDetails: { path: ['executionId'], equals: executionId },
          },
          select: { recoveryDetails: true },
        })
      : null;
    // This very process started the execution and may still be running it.
    if (
      details(start?.recoveryDetails)?.workerInstanceId ===
      this.workerInstanceId
    )
      throw new ConflictException({
        code: 'RECOVERY_EXECUTION_MAY_BE_RUNNING',
      });
    const completedAt = new Date();
    await tx.policyRecoveryAttempt.update({
      where: { id: attemptId },
      data: {
        status: 'SUPERSEDED',
        completedAt,
        failureCode: 'RECOVERY_SUPERSEDED',
      },
    });
    const nextToken = await this.ownership.supersedeRecovery(
      tx,
      target.ownerToken,
      attemptId,
    );
    const event = await recordAudit(tx, {
      actorKind: 'USER',
      actorUserId: actorId,
      scopeId,
      recoveryAttemptId: attemptId,
      action: 'RECOVERY_SUPERSEDED',
      outcome: 'CONFIRMED',
      recoveryDetails: {
        schemaVersion: 1,
        reason,
        previousAttemptStatus: 'VERIFYING',
        blockedBy:
          latest.action === 'RECOVERY_EXECUTION_STARTED'
            ? 'INTERRUPTED_EXECUTION'
            : 'UNREOPENED_EXECUTION_FAILURE',
        ...(executionId ? { executionId } : {}),
        previousOwnerTokenDigest: ownerTokenDigest(target.ownerToken),
        newOwnerTokenDigest: ownerTokenDigest(nextToken),
        previousWorkersStopped: true,
        adguardStoppedAndRestarted: true,
        workerInstanceId: this.workerInstanceId,
      },
    });
    return {
      attemptId,
      status: 'SUPERSEDED' as const,
      targetState: 'UNRESOLVED' as const,
      targetRecoveryAttemptId: null,
      nextStep: 'INITIATE_RECOVERY' as const,
      supersededAt: event.occurredAt.toISOString(),
    };
  }
}
