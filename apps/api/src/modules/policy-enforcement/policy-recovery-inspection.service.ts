import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma } from '@prisma/client';
import { AdGuardClient } from '../../adapters/adguard/adguard.client';
import { AdGuardHealthService } from '../../adapters/adguard/adguard-health.service';
import { AdGuardPolicyAdapter } from '../../adapters/adguard/adguard-policy.adapter';
import { PrismaService } from '../../common/database/prisma.service';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import {
  validateObservedConfiguration,
  validateOwnedChanges,
} from './policy-snapshot.validator';
import { classifyRecoveryConfiguration } from './recovery-inspection-classifier';
import { assertWriteFenced } from './recovery-fence';
import { auditRecoveryRejection } from './recovery-audit';

type Actor = { id: string; roles: readonly string[] };

/**
 * Read-only AdGuard inspection in three steps, so no database transaction or
 * row lock is held during AdGuard network requests:
 *
 * 1. A short transaction locks the ownership row, checks the recovery owner,
 *    grant, attempt, lease and inspection history, and records
 *    `RECOVERY_INSPECTION_STARTED` (a durable trace, even if interrupted).
 * 2. AdGuard authentication, health and configuration reads, outside any
 *    transaction.
 * 3. A short transaction re-locks the ownership row and requires the same
 *    owner token, attempt state, lease evidence and latest revision before
 *    persisting the snapshot, findings, status and completion audit.
 *
 * Serialization is optimistic under the ownership row lock: if another
 * inspection commits first, this one is rejected with
 * `RECOVERY_INSPECTION_CONCURRENT` and persists nothing but its rejection.
 * Decisions and preflight are unaffected: they already require the latest
 * committed revision, which a commit here advances atomically.
 */
@Injectable()
export class PolicyRecoveryInspectionService {
  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
    private readonly client: AdGuardClient,
    private readonly health: AdGuardHealthService,
    private readonly adapter: AdGuardPolicyAdapter,
  ) {}

  async inspect(actor: Actor, scopeId: string, attemptId: string) {
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      return await this.run(actor, scopeId, attemptId);
    } catch (error) {
      await auditRecoveryRejection(this.db, {
        actorId: actor.id,
        scopeId,
        attemptId,
        action: 'RECOVERY_INSPECTION_REJECTED',
        error,
      });
      throw error;
    }
  }

  private async run(actor: Actor, scopeId: string, attemptId: string) {
    const inspectionToken = randomUUID();
    const initial = await this.db.$transaction(async (tx) => {
      const evidence = await this.evidence(tx, actor.id, scopeId, attemptId);
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: actor.id,
          scopeId,
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_INSPECTION_STARTED',
          outcome: 'REQUESTED',
          recoveryDetails: {
            schemaVersion: 1,
            inspectionToken,
            expectedRevision: evidence.nextRevision,
          },
        },
      });
      return evidence;
    });

    const observed = await this.readLive(initial.scopeSelector);
    let classification: ReturnType<typeof classifyRecoveryConfiguration>;
    try {
      classification = classifyRecoveryConfiguration(
        initial.baseline,
        initial.planned,
        observed,
      );
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_BASELINE_REVIEW_REQUIRED',
      });
    }

    return this.db.$transaction(async (tx) => {
      const current = await this.evidence(tx, actor.id, scopeId, attemptId);
      if (current.ownerToken !== initial.ownerToken)
        throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
      if (current.nextRevision !== initial.nextRevision)
        throw new ConflictException({
          code: 'RECOVERY_INSPECTION_CONCURRENT',
        });
      if (!isDeepStrictEqual(current.signature, initial.signature))
        throw new ConflictException({ code: 'RECOVERY_INSPECTION_STALE' });
      const revision = current.nextRevision;
      const observedAt = new Date(observed.observedAt);
      if (classification.ambiguous.length)
        await tx.policyRecoveryFinding.createMany({
          data: classification.ambiguous.map((entry) => ({
            recoveryAttemptId: attemptId,
            inspectionRevision: revision,
            ...entry,
            observedAt,
            resolutionState: 'PENDING',
          })),
        });
      // Same digest as before the refactor: insertion-ordered fields without observedAt.
      const observedDigest = createHash('sha256')
        .update(JSON.stringify({ ...observed, observedAt: undefined }))
        .digest('hex');
      await tx.policyRecoveryInspectionSnapshot.create({
        data: {
          recoveryAttemptId: attemptId,
          inspectionRevision: revision,
          observedConfiguration: observed as unknown as Prisma.InputJsonObject,
          observedAt,
        },
      });
      await this.ownership.assertRecoveryOwner(
        tx,
        initial.ownerToken,
        attemptId,
      );
      await tx.policyRecoveryAttempt.update({
        where: { id: attemptId },
        data: { status: 'AWAITING_OPERATOR_DECISIONS' },
      });
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: actor.id,
          scopeId,
          recoveryAttemptId: attemptId,
          action: 'RECOVERY_INSPECTION_COMPLETED',
          outcome: 'CONFIRMED',
          recoveryDetails: {
            schemaVersion: 1,
            inspectionRevision: revision,
            observedDigest,
            ambiguousCount: classification.ambiguous.length,
            missingCount: classification.missing.length,
          },
        },
      });
      const findings = await tx.policyRecoveryFinding.findMany({
        where: { recoveryAttemptId: attemptId, inspectionRevision: revision },
        orderBy: [{ kind: 'asc' }, { value: 'asc' }, { id: 'asc' }],
      });
      return {
        attemptId,
        inspectionRevision: revision,
        observedAt: observed.observedAt,
        classification,
        findings,
      };
    });
  }

  /** Authentication, health and configuration reads; no transaction is open. */
  private async readLive(selector: string) {
    try {
      await this.client.verifyManagementAuthentication();
      if ((await this.health.check()).status !== 'up')
        throw new Error('unhealthy');
    } catch {
      throw new ServiceUnavailableException({
        code: 'RECOVERY_ADGUARD_HEALTH_FAILED',
      });
    }
    try {
      const observed = validateObservedConfiguration(
        await this.adapter.readBaseline(selector),
      );
      if (!observed.protectionEnabled || !observed.filteringEnabled)
        throw new Error('unhealthy');
      return observed;
    } catch {
      throw new ServiceUnavailableException({
        code: 'RECOVERY_INSPECTION_READ_FAILED',
      });
    }
  }

  /** Locks the ownership row; must run inside a short transaction. */
  private async evidence(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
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
    const scope = await this.leases.lockAndAuthorizeScope(
      tx,
      actorId,
      scopeId,
      { allowInactiveForRecovery: true, requireRole: 'NET' },
    );
    const attempt = await tx.policyRecoveryAttempt.findFirst({
      where: {
        id: attemptId,
        scopeId,
        targetKey: ADGUARD_MVP_TARGET,
        status: { in: ['INSPECTING', 'AWAITING_OPERATOR_DECISIONS'] },
      },
      include: {
        policyLease: {
          include: {
            operations: { orderBy: { id: 'asc' } },
            policyVersion: true,
          },
        },
      },
    });
    if (!attempt) {
      // The attempt exists but is in another state (e.g. VERIFYING during execution).
      const exists = await tx.policyRecoveryAttempt.findFirst({
        where: { id: attemptId, scopeId },
        select: { id: true },
      });
      if (exists)
        throw new ConflictException({ code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' });
    }
    if (
      !attempt?.policyLease ||
      attempt.policyLease.scopeId !== scopeId ||
      scope.adapterType !== 'ADGUARD_HOME'
    )
      throw new ConflictException({
        code: 'RECOVERY_BASELINE_REVIEW_REQUIRED',
      });
    // H1: no inspection after an uncertain write until it is fenced.
    const fence = await assertWriteFenced(tx, attemptId);
    const lease = attempt.policyLease;
    if (!lease.operations.some((op) => op.action === 'APPLY'))
      throw new ConflictException({
        code: 'RECOVERY_OPERATION_EVIDENCE_MISSING',
      });
    let baseline: ReturnType<typeof validateObservedConfiguration>;
    let planned: ReturnType<typeof validateOwnedChanges>;
    try {
      baseline = validateObservedConfiguration(lease.originalConfiguration);
      planned = validateOwnedChanges(lease.ownedChanges);
      if (baseline.networkSelector !== scope.networkSelector)
        throw new Error('selector changed');
      const expected = this.adapter.planOwnedChanges(
        lease.policyVersion.content,
        baseline,
      ).ownedChanges;
      const keys = (changes: typeof planned) =>
        changes.changes
          .map(({ kind, value }) => JSON.stringify([kind, value]))
          .sort();
      if (!isDeepStrictEqual(keys(expected), keys(planned)))
        throw new Error('planned entries conflict with policy version');
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_BASELINE_REVIEW_REQUIRED',
      });
    }
    const earlier = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_INSPECTION_COMPLETED',
      },
      select: { recoveryDetails: true },
    });
    const revisions = earlier.map(({ recoveryDetails }) => {
      if (
        !recoveryDetails ||
        typeof recoveryDetails !== 'object' ||
        Array.isArray(recoveryDetails) ||
        typeof recoveryDetails.inspectionRevision !== 'number' ||
        !Number.isSafeInteger(recoveryDetails.inspectionRevision) ||
        recoveryDetails.inspectionRevision < 1
      )
        throw new ConflictException({
          code: 'RECOVERY_INSPECTION_HISTORY_INVALID',
        });
      return recoveryDetails.inspectionRevision;
    });
    return {
      ownerToken: target.ownerToken,
      scopeSelector: scope.networkSelector,
      baseline,
      planned,
      nextRevision: Math.max(0, ...revisions) + 1,
      // Everything the classification depends on, as committed.
      signature: {
        attemptStatus: attempt.status,
        leaseId: lease.id,
        scopeSelector: scope.networkSelector,
        originalConfiguration: lease.originalConfiguration,
        ownedChanges: lease.ownedChanges,
        policyContent: lease.policyVersion.content,
        operations: lease.operations,
        // A fence recorded during the read invalidates this inspection.
        writeFenceCount: fence.fenceCount,
      },
    };
  }
}
