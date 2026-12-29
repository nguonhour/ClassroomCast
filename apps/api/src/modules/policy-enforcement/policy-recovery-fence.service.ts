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
import type { RecoveryAttestations } from './policy-recovery.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { auditRecoveryRejection } from './recovery-audit';
import { WRITE_FENCE_EVENT, writeFenceState } from './recovery-fence';
import { WORKER_INSTANCE_ID } from './worker-instance';
import {
  RECOVERY_CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';

type Actor = { id: string; roles: readonly string[] };

const details = (value: Prisma.JsonValue | null | undefined) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export interface WriteFenceInput extends RecoveryAttestations {
  executionId: string;
}

/**
 * H1: records the write fence an uncertain execution requires before any new
 * inspection. A request timeout or abort does not prove AdGuard stopped
 * processing a request it already received. The fence is the operator's
 * fresh attestation that every API worker able to send AdGuard requests has
 * stopped and that the AdGuard process was stopped and restarted, so no
 * request accepted by the old process can still be applied. The fence must
 * name the uncertain execution and is refused in the process that issued it.
 * It changes no state other than recording the fence; the target stays
 * UNRESOLVED and the attempt INSPECTING.
 */
@Injectable()
export class PolicyRecoveryFenceService {
  protected readonly workerInstanceId: string = WORKER_INSTANCE_ID;

  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  async fence(
    actor: Actor,
    scopeId: string,
    attemptId: string,
    input: WriteFenceInput,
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
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      return await this.db.$transaction((tx) =>
        this.record(tx, actor.id, scopeId, attemptId, input.executionId),
      );
    } catch (error) {
      await auditRecoveryRejection(this.db, {
        actorId: actor.id,
        scopeId,
        attemptId,
        action: 'RECOVERY_WRITE_FENCE_REJECTED',
        error,
      });
      throw error;
    }
  }

  private async record(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    executionId: string,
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
    await this.ownership.assertRecoveryOwner(tx, target.ownerToken, attemptId);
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
    // An uncertain failure that reopened the attempt leaves it INSPECTING.
    // Any other blocked state needs supervised supersession instead.
    if (attempt?.status !== 'INSPECTING')
      throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
    const state = await writeFenceState(tx, attemptId);
    if (state.unfenced.length === 0)
      throw new ConflictException({
        code: 'RECOVERY_WRITE_FENCE_NOT_REQUIRED',
      });
    if (state.unfenced.length !== 1 || state.unfenced[0] !== executionId)
      throw new ConflictException({
        code: 'RECOVERY_WRITE_FENCE_EXECUTION_MISMATCH',
      });
    const start = await tx.auditEvent.findFirst({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_EXECUTION_STARTED',
        recoveryDetails: { path: ['executionId'], equals: executionId },
      },
      select: { recoveryDetails: true },
    });
    // The process that sent the uncertain write must not be the one fencing it.
    if (
      details(start?.recoveryDetails)?.workerInstanceId ===
      this.workerInstanceId
    )
      throw new ConflictException({ code: 'RECOVERY_WORKER_NOT_RESTARTED' });
    const inspections = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_INSPECTION_COMPLETED',
      },
      select: { recoveryDetails: true },
    });
    const inspectionRevisionAtFence = Math.max(
      0,
      ...inspections.map(({ recoveryDetails }) => {
        const value = details(recoveryDetails)?.inspectionRevision;
        if (typeof value !== 'number' || !Number.isSafeInteger(value))
          throw new ConflictException({
            code: 'RECOVERY_INSPECTION_HISTORY_INVALID',
          });
        return value;
      }),
    );
    const event = await recordAudit(tx, {
      actorKind: 'USER',
      actorUserId: actorId,
      scopeId,
      recoveryAttemptId: attemptId,
      action: WRITE_FENCE_EVENT,
      outcome: 'CONFIRMED',
      recoveryDetails: {
        schemaVersion: 1,
        executionIds: [executionId],
        inspectionRevisionAtFence,
        previousWorkersStopped: true,
        adguardStoppedAndRestarted: true,
        workerInstanceId: this.workerInstanceId,
      },
    });
    return {
      attemptId,
      executionId,
      fenceEventId: event.id,
      inspectionRevisionAtFence,
      status: 'INSPECTING' as const,
      fencedAt: event.occurredAt.toISOString(),
    };
  }
}
