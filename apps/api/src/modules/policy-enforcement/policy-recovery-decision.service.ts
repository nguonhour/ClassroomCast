import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma.service';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { auditRecoveryRejection } from './recovery-audit';

export interface RecoveryDecisionInput {
  inspectionRevision: number;
  decision: 'KEEP' | 'REMOVE' | 'UNABLE_TO_DETERMINE';
  reason: string;
}

/** Record decisions only; this service never executes a decision. */
@Injectable()
export class PolicyRecoveryDecisionService {
  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  async record(
    actor: { id: string; roles: readonly string[] },
    scopeId: string,
    attemptId: string,
    findingId: string,
    input: RecoveryDecisionInput,
  ) {
    try {
      return await this.recordChecked(
        actor,
        scopeId,
        attemptId,
        findingId,
        input,
      );
    } catch (error) {
      // The operator's reason is never copied into a rejection record.
      await auditRecoveryRejection(this.db, {
        actorId: actor.id,
        scopeId,
        attemptId,
        action: 'RECOVERY_DECISION_REJECTED',
        error,
        inspectionRevision: input?.inspectionRevision,
        findingId,
      });
      throw error;
    }
  }

  private async recordChecked(
    actor: { id: string; roles: readonly string[] },
    scopeId: string,
    attemptId: string,
    findingId: string,
    input: RecoveryDecisionInput,
  ) {
    if (!actor.roles.includes('NET'))
      throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    if (
      !Number.isSafeInteger(input.inspectionRevision) ||
      input.inspectionRevision < 1 ||
      !['KEEP', 'REMOVE', 'UNABLE_TO_DETERMINE'].includes(input.decision) ||
      typeof input.reason !== 'string' ||
      !input.reason.trim() ||
      input.reason.trim().length > 1000 ||
      [...input.reason].some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
      })
    ) {
      throw new BadRequestException({ code: 'INVALID_RECOVERY_DECISION' });
    }
    const reason = input.reason.trim();
    await this.leases.authorizeScopeRead(actor.id, scopeId);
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
      await this.leases.lockAndAuthorizeScope(tx, actor.id, scopeId, {
        allowInactiveForRecovery: true,
        requireRole: 'NET',
      });
      const attempt = await tx.policyRecoveryAttempt.findFirst({
        where: {
          id: attemptId,
          scopeId,
          targetKey: ADGUARD_MVP_TARGET,
          status: 'AWAITING_OPERATOR_DECISIONS',
        },
        select: { id: true },
      });
      if (!attempt)
        throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
      const inspections = await tx.auditEvent.findMany({
        where: {
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_INSPECTION_COMPLETED',
          outcome: 'CONFIRMED',
        },
        select: { recoveryDetails: true },
      });
      const revisions = inspections.map(({ recoveryDetails }) => {
        if (
          !recoveryDetails ||
          typeof recoveryDetails !== 'object' ||
          Array.isArray(recoveryDetails) ||
          !('inspectionRevision' in recoveryDetails) ||
          typeof recoveryDetails.inspectionRevision !== 'number' ||
          !Number.isSafeInteger(recoveryDetails.inspectionRevision) ||
          recoveryDetails.inspectionRevision < 1
        )
          throw new ConflictException({
            code: 'RECOVERY_INSPECTION_HISTORY_INVALID',
          });
        return recoveryDetails.inspectionRevision;
      });
      if (
        revisions.length === 0 ||
        input.inspectionRevision !== Math.max(...revisions)
      )
        throw new ConflictException({ code: 'RECOVERY_INSPECTION_STALE' });
      const finding = await tx.policyRecoveryFinding.findFirst({
        where: { id: findingId, recoveryAttemptId: attemptId },
        select: {
          id: true,
          inspectionRevision: true,
          resolutionState: true,
          baselineCount: true,
          observedCount: true,
        },
      });
      if (!finding)
        throw new NotFoundException({ code: 'RECOVERY_FINDING_NOT_FOUND' });
      if (finding.inspectionRevision !== input.inspectionRevision)
        throw new ConflictException({ code: 'RECOVERY_INSPECTION_STALE' });
      if (
        finding.resolutionState !== 'PENDING' ||
        finding.baselineCount !== 0 ||
        finding.observedCount < 1
      )
        throw new ConflictException({ code: 'RECOVERY_FINDING_NOT_ELIGIBLE' });
      const previous = await tx.auditEvent.findMany({
        where: {
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_FINDING_DECISION',
        },
        select: { recoveryDetails: true },
      });
      if (
        previous.some(
          ({ recoveryDetails }) =>
            recoveryDetails &&
            typeof recoveryDetails === 'object' &&
            !Array.isArray(recoveryDetails) &&
            'findingId' in recoveryDetails &&
            recoveryDetails.findingId === findingId,
        )
      )
        throw new ConflictException({
          code: 'RECOVERY_DECISION_ALREADY_RECORDED',
        });
      await this.ownership.assertRecoveryOwner(
        tx,
        target.ownerToken,
        attemptId,
      );
      const event = await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: actor.id,
          scopeId,
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_FINDING_DECISION',
          outcome: 'CONFIRMED',
          recoveryDetails: {
            schemaVersion: 1,
            findingId,
            inspectionRevision: input.inspectionRevision,
            decision: input.decision,
            reason,
          },
        },
        select: { id: true, occurredAt: true },
      });
      return {
        attemptId,
        findingId,
        inspectionRevision: input.inspectionRevision,
        decision: input.decision,
        reason,
        operatorId: actor.id,
        auditEventId: event.id,
        recordedAt: event.occurredAt.toISOString(),
      };
    });
  }
}
