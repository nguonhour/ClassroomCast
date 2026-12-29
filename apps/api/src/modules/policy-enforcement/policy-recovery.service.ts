import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { recordAudit } from '../audit/audit.service';
import { PrismaService } from '../../common/database/prisma.service';
import {
  ACTIVE_POLICY_LEASE_STATES,
  PolicyLeaseService,
} from './policy-lease.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import {
  RECOVERY_CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';

export interface RecoveryAttestations {
  previousWorkersStopped: boolean;
  adguardStoppedAndRestarted: boolean;
}

/** Initiates quarantine recovery only; no AdGuard writes or release are performed. */
@Injectable()
export class PolicyRecoveryService {
  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  async initiate(
    actor: { id: string; roles: readonly string[] },
    scopeId: string,
    attestations: RecoveryAttestations,
  ) {
    if (!actor.roles.includes('NET'))
      throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    if (
      attestations.previousWorkersStopped !== true ||
      attestations.adguardStoppedAndRestarted !== true
    ) {
      throw new BadRequestException({ code: 'RECOVERY_ATTESTATIONS_REQUIRED' });
    }
    await this.leases.authorizeScopeRead(actor.id, scopeId);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.ownership.lockRecoverableTarget(tx);
        const scope = await this.leases.lockAndAuthorizeScope(
          tx,
          actor.id,
          scopeId,
          { allowInactiveForRecovery: true, requireRole: 'NET' },
        );
        if (scope.adapterType !== 'ADGUARD_HOME')
          throw new ConflictException({
            code: 'RECOVERY_SCOPE_TARGET_MISMATCH',
          });
        // All scopes use the same effective target. Never guess which legacy
        // lease supplies the baseline or authorize a different scope's grant.
        const active = await tx.policyLease.findMany({
          where: { leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] } },
          select: { id: true, scopeId: true },
          take: 2,
        });
        if (active.length !== 1 || active[0].scopeId !== scopeId) {
          throw new ConflictException({
            code: 'RECOVERY_LEASE_REVIEW_REQUIRED',
          });
        }
        // D04: recovery never removes an open class's restrictions; the
        // teacher ends the class first. Checked before the target is taken.
        await refuseIfLeaseClassroomOpen(
          tx,
          active[0].id,
          RECOVERY_CLASSROOM_OPEN,
        );
        const now = new Date();
        const attempt = await tx.policyRecoveryAttempt.create({
          data: {
            targetKey: ADGUARD_MVP_TARGET,
            scopeId,
            policyLeaseId: active[0].id,
            initiatedByUserId: actor.id,
            status: 'INSPECTING',
            workersStoppedAttestedAt: now,
            adguardRestartAttestedAt: now,
          },
        });
        await this.ownership.acquireRecovery(tx, attempt.id);
        await recordAudit(tx, {
          actorKind: 'USER',
          actorUserId: actor.id,
          scopeId,
          action: 'RECOVERY_INITIATED',
          outcome: 'CONFIRMED',
          recoveryAttemptId: attempt.id,
          recoveryDetails: {
            schemaVersion: 1,
            previousWorkersStopped: true,
            adguardStoppedAndRestarted: true,
            ownershipAcquired: true,
          },
        });
        return {
          attemptId: attempt.id,
          targetKey: attempt.targetKey,
          scopeId,
          status: attempt.status,
          initiatedAt: attempt.createdAt.toISOString(),
          workersStoppedAttestedAt: now.toISOString(),
          adguardRestartAttestedAt: now.toISOString(),
        };
      });
    } catch (error) {
      if (error instanceof ConflictException) {
        // This event is deliberately outside the rolled-back acquisition transaction.
        await recordAudit(this.db, {
          actorKind: 'USER',
          actorUserId: actor.id,
          scopeId,
          action: 'RECOVERY_INITIATION_REJECTED',
          outcome: 'FAILED',
        });
      }
      throw error;
    }
  }
}
