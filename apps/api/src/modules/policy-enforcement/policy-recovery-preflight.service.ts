import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { recordAudit } from '../audit/audit.service';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AdGuardClient } from '../../adapters/adguard/adguard.client';
import { AdGuardHealthService } from '../../adapters/adguard/adguard-health.service';
import { AdGuardPolicyAdapter } from '../../adapters/adguard/adguard-policy.adapter';
import { PrismaService } from '../../common/database/prisma.service';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { ADGUARD_MVP_TARGET } from './policy-target';
import { assertWriteFenced } from './recovery-fence';
import { auditRecoveryRejection } from './recovery-audit';
import {
  validateObservedConfiguration,
  validateOwnedChanges,
} from './policy-snapshot.validator';
import { classifyRecoveryConfiguration } from './recovery-inspection-classifier';
import {
  configurationsEqual,
  createPreflightPlan,
  validateOperationEvidence,
  type PreflightDecision,
} from './recovery-preflight-plan';
import {
  RECOVERY_CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';

export function ownerTokenDigest(ownerToken: string): string {
  return createHash('sha256')
    .update(`recovery-owner:${ownerToken}`)
    .digest('hex');
}

/** The checks every persisted plan has passed; a failed check persists no plan. */
const PREFLIGHT_VALIDATIONS = [
  'RECOVERY_OWNER_CURRENT',
  'NET_ROLE_AND_SCOPE_GRANT',
  'ATTEMPT_AWAITING_DECISIONS',
  'LATEST_INSPECTION_REVISION',
  'FINDINGS_MATCH_REVISION',
  'DECISIONS_BOUND_TO_FINDINGS',
  'DECISIONS_COMPLETE_AND_DETERMINED',
  'BASELINE_AND_OPERATION_EVIDENCE_VALID',
  'LIVE_CONFIGURATION_MATCHES_INSPECTION',
  'EVIDENCE_UNCHANGED_AFTER_EXTERNAL_READS',
] as const;

/**
 * Read-only recovery preflight. It never writes to AdGuard, never changes the
 * attempt status and never releases ownership; the only durable results are
 * an immutable plan with its audit event, or an audited rejection.
 */
@Injectable()
export class PolicyRecoveryPreflightService {
  constructor(
    private readonly db: PrismaService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
    private readonly client: AdGuardClient,
    private readonly health: AdGuardHealthService,
    private readonly adapter: AdGuardPolicyAdapter,
  ) {}

  async preflight(
    actor: { id: string; roles: readonly string[] },
    scopeId: string,
    attemptId: string,
    revision: number,
  ) {
    try {
      if (!actor.roles.includes('NET'))
        throw new ForbiddenException({ code: 'ACCESS_DENIED' });
      if (!Number.isSafeInteger(revision) || revision < 1)
        throw new BadRequestException({ code: 'INVALID_RECOVERY_PREFLIGHT' });
      await this.leases.authorizeScopeRead(actor.id, scopeId);
      return await this.run(actor, scopeId, attemptId, revision);
    } catch (error) {
      await auditRecoveryRejection(this.db, {
        actorId: actor.id,
        scopeId,
        attemptId,
        action: 'RECOVERY_PREFLIGHT_REJECTED',
        error,
        inspectionRevision: revision,
      });
      throw error;
    }
  }

  /**
   * Read-only check that a stored plan is still the one to execute. Phase 4B
   * must call it inside the transaction that locks the ownership row,
   * immediately before any AdGuard write and again before finalization. A
   * plan is current only if the same recovery owner still holds the target,
   * the attempt still awaits decisions, the plan belongs to the latest
   * inspection revision and snapshot, no later plan exists, and the recorded
   * decisions are exactly those the plan references.
   */
  async assertPlanCurrent(
    tx: Prisma.TransactionClient,
    attemptId: string,
    planId: string,
    ownerToken: string,
    // Execution re-checks its plan after moving the attempt to VERIFYING.
    expectedStatus:
      | 'AWAITING_OPERATOR_DECISIONS'
      | 'VERIFYING' = 'AWAITING_OPERATOR_DECISIONS',
  ) {
    await this.ownership.assertRecoveryOwner(tx, ownerToken, attemptId);
    const stale = () =>
      new ConflictException({ code: 'RECOVERY_PLAN_NOT_CURRENT' });
    const attempt = await tx.policyRecoveryAttempt.findUnique({
      where: { id: attemptId },
      select: { status: true },
    });
    if (attempt?.status !== expectedStatus) throw stale();
    const newest = await tx.policyRecoveryExecutionPlan.findFirst({
      where: { recoveryAttemptId: attemptId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!newest || newest.id !== planId) throw stale();
    const plan = newest.plan as Record<string, unknown>;
    const inspections = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_INSPECTION_COMPLETED',
        outcome: 'CONFIRMED',
      },
      select: { recoveryDetails: true },
    });
    const latest = Math.max(
      0,
      ...inspections.map(({ recoveryDetails }) => {
        const value =
          recoveryDetails &&
          typeof recoveryDetails === 'object' &&
          !Array.isArray(recoveryDetails)
            ? recoveryDetails.inspectionRevision
            : undefined;
        if (typeof value !== 'number' || !Number.isSafeInteger(value))
          throw stale();
        return value;
      }),
    );
    const snapshot = await tx.policyRecoveryInspectionSnapshot.findUnique({
      where: {
        recoveryAttemptId_inspectionRevision: {
          recoveryAttemptId: attemptId,
          inspectionRevision: newest.inspectionRevision,
        },
      },
      select: { id: true },
    });
    if (
      newest.inspectionRevision !== latest ||
      plan.inspectionRevision !== latest ||
      plan.attemptId !== attemptId ||
      plan.inspectionSnapshotId !== snapshot?.id ||
      plan.ownerTokenDigest !== ownerTokenDigest(ownerToken)
    )
      throw stale();
    const decisions = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_FINDING_DECISION',
      },
      select: { id: true, recoveryDetails: true },
    });
    const recorded = decisions
      .filter(
        ({ recoveryDetails }) =>
          recoveryDetails &&
          typeof recoveryDetails === 'object' &&
          !Array.isArray(recoveryDetails) &&
          recoveryDetails.inspectionRevision === latest,
      )
      .map(({ id, recoveryDetails }) => {
        const details = recoveryDetails as Record<string, unknown>;
        return JSON.stringify([details.findingId, id, details.decision]);
      })
      .sort();
    const referenced = Array.isArray(plan.decisionReferences)
      ? (plan.decisionReferences as Record<string, unknown>[])
          .map((ref) =>
            JSON.stringify([ref.findingId, ref.auditEventId, ref.decision]),
          )
          .sort()
      : null;
    if (!referenced || !isDeepStrictEqual(recorded, referenced)) throw stale();
    // H1: a plan from an inspection that does not postdate the latest write
    // fence, or any unfenced uncertain execution, is never current.
    await assertWriteFenced(tx, attemptId, newest.inspectionRevision);
    return newest;
  }

  private async run(
    actor: { id: string; roles: readonly string[] },
    scopeId: string,
    attemptId: string,
    revision: number,
  ) {
    const initial = await this.db.$transaction((tx) =>
      this.evidence(tx, actor.id, scopeId, attemptId, revision),
    );
    // External reads occur without a database transaction. Their results are
    // committed only if ownership, revision, decisions and baseline still match.
    let first: ReturnType<typeof validateObservedConfiguration>;
    let second: ReturnType<typeof validateObservedConfiguration>;
    try {
      await this.client.verifyManagementAuthentication();
      if ((await this.health.check()).status !== 'up')
        throw new Error('unhealthy');
      first = validateObservedConfiguration(
        await this.adapter.readBaseline(initial.scopeSelector),
      );
      second = validateObservedConfiguration(
        await this.adapter.readBaseline(initial.scopeSelector),
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'RECOVERY_PREFLIGHT_READ_FAILED',
      });
    }
    if (
      !configurationsEqual(initial.observed, first) ||
      !configurationsEqual(first, second)
    )
      throw new ConflictException({ code: 'RECOVERY_INSPECTION_STALE' });
    let planned: ReturnType<typeof createPreflightPlan>;
    try {
      planned = createPreflightPlan(
        initial.baseline,
        second,
        initial.decisions,
      );
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_PREFLIGHT_REVIEW_REQUIRED',
      });
    }
    return this.db.$transaction(async (tx) => {
      const current = await this.evidence(
        tx,
        actor.id,
        scopeId,
        attemptId,
        revision,
      );
      if (
        current.ownerToken !== initial.ownerToken ||
        JSON.stringify(current.signature) !== JSON.stringify(initial.signature)
      )
        throw new ConflictException({ code: 'RECOVERY_PREFLIGHT_STALE' });
      await this.ownership.assertRecoveryOwner(
        tx,
        initial.ownerToken,
        attemptId,
      );
      const id = randomUUID();
      const createdAt = new Date();
      const plan = {
        schemaVersion: 1,
        id,
        attemptId,
        targetKey: ADGUARD_MVP_TARGET,
        scopeId,
        policyLeaseId: initial.leaseId,
        // Binds the plan to this recovery owner without storing its token.
        ownerTokenDigest: ownerTokenDigest(initial.ownerToken),
        inspectionRevision: revision,
        inspectionSnapshotId: initial.snapshotId,
        decisionReferences: initial.decisions.map(
          ({ findingId, auditEventId, decision }) => ({
            findingId,
            auditEventId,
            decision,
          }),
        ),
        createdAt: createdAt.toISOString(),
        validations: PREFLIGHT_VALIDATIONS.map((check) => ({
          check,
          result: 'PASSED' as const,
        })),
        ...planned,
      };
      await tx.policyRecoveryExecutionPlan.create({
        data: {
          id,
          recoveryAttemptId: attemptId,
          inspectionRevision: revision,
          createdByUserId: actor.id,
          createdAt,
          plan: plan as unknown as Prisma.InputJsonObject,
        },
      });
      await recordAudit(tx, {
        actorKind: 'USER',
        actorUserId: actor.id,
        scopeId,
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_PREFLIGHT_COMPLETED',
        outcome: 'CONFIRMED',
        recoveryDetails: {
          schemaVersion: 1,
          inspectionRevision: revision,
          planId: id,
          baselineDigest: planned.baselineDigest,
          currentDigest: planned.currentDigest,
          expectedDigest: planned.expectedDigest,
          retainedCount: planned.retained.length,
          removalCount: planned.removals.length,
        },
      });
      return plan;
    });
  }

  private async evidence(
    tx: Prisma.TransactionClient,
    actorId: string,
    scopeId: string,
    attemptId: string,
    revision: number,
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
    await assertWriteFenced(tx, attemptId, revision);
    const attempt = await tx.policyRecoveryAttempt.findFirst({
      where: {
        id: attemptId,
        scopeId,
        targetKey: ADGUARD_MVP_TARGET,
        status: 'AWAITING_OPERATOR_DECISIONS',
      },
      include: {
        policyLease: {
          include: {
            policyVersion: true,
            operations: { orderBy: { id: 'asc' } },
          },
        },
      },
    });
    // D04: recovery never removes an open class's restrictions.
    await refuseIfLeaseClassroomOpen(
      tx,
      attempt?.policyLeaseId,
      RECOVERY_CLASSROOM_OPEN,
    );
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
    const lease = attempt.policyLease;
    if (!lease.operations.some((op) => op.action === 'APPLY'))
      throw new ConflictException({
        code: 'RECOVERY_OPERATION_EVIDENCE_MISSING',
      });
    try {
      validateOperationEvidence(lease.operations);
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_OPERATION_EVIDENCE_CONFLICT',
      });
    }
    let baseline: ReturnType<typeof validateObservedConfiguration>;
    let owned: ReturnType<typeof validateOwnedChanges>;
    try {
      baseline = validateObservedConfiguration(lease.originalConfiguration);
      owned = validateOwnedChanges(lease.ownedChanges);
      if (baseline.networkSelector !== scope.networkSelector)
        throw new Error('selector');
      const expected = this.adapter.planOwnedChanges(
        lease.policyVersion.content,
        baseline,
      ).ownedChanges;
      const keys = (changes: typeof owned) =>
        changes.changes
          .map(({ kind, value }) => JSON.stringify([kind, value]))
          .sort();
      if (JSON.stringify(keys(expected)) !== JSON.stringify(keys(owned)))
        throw new Error('policy mismatch');
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_BASELINE_REVIEW_REQUIRED',
      });
    }
    const inspections = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_INSPECTION_COMPLETED',
        outcome: 'CONFIRMED',
      },
      select: { id: true, recoveryDetails: true },
      orderBy: { id: 'asc' },
    });
    const revisionOf = (details: Prisma.JsonValue | null) => {
      if (
        !details ||
        typeof details !== 'object' ||
        Array.isArray(details) ||
        typeof details.inspectionRevision !== 'number' ||
        !Number.isSafeInteger(details.inspectionRevision) ||
        details.inspectionRevision < 1
      )
        throw new ConflictException({
          code: 'RECOVERY_INSPECTION_HISTORY_INVALID',
        });
      return details.inspectionRevision;
    };
    const revisions = inspections.map((event) =>
      revisionOf(event.recoveryDetails),
    );
    if (
      !revisions.length ||
      Math.max(...revisions) !== revision ||
      revisions.filter((v) => v === revision).length !== 1
    )
      throw new ConflictException({ code: 'RECOVERY_INSPECTION_STALE' });
    const snapshot = await tx.policyRecoveryInspectionSnapshot.findUnique({
      where: {
        recoveryAttemptId_inspectionRevision: {
          recoveryAttemptId: attemptId,
          inspectionRevision: revision,
        },
      },
    });
    if (!snapshot)
      throw new ConflictException({ code: 'RECOVERY_REINSPECTION_REQUIRED' });
    let observed: ReturnType<typeof validateObservedConfiguration>;
    try {
      observed = validateObservedConfiguration(snapshot.observedConfiguration);
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_INSPECTION_HISTORY_INVALID',
      });
    }
    let classification: ReturnType<typeof classifyRecoveryConfiguration>;
    try {
      classification = classifyRecoveryConfiguration(baseline, owned, observed);
    } catch {
      throw new ConflictException({
        code: 'RECOVERY_BASELINE_REVIEW_REQUIRED',
      });
    }
    const findings = await tx.policyRecoveryFinding.findMany({
      where: { recoveryAttemptId: attemptId, inspectionRevision: revision },
      orderBy: { id: 'asc' },
    });
    const entryKey = (item: {
      kind: string;
      value: string;
      baselineCount: number;
      observedCount: number;
      snapshotApplied: boolean | null;
    }) =>
      JSON.stringify([
        item.kind,
        item.value,
        item.baselineCount,
        item.observedCount,
        item.snapshotApplied,
      ]);
    if (
      JSON.stringify(findings.map(entryKey).sort()) !==
      JSON.stringify(classification.ambiguous.map(entryKey).sort())
    )
      throw new ConflictException({ code: 'RECOVERY_FINDINGS_INCONSISTENT' });
    const events = await tx.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_FINDING_DECISION',
      },
      select: { id: true, recoveryDetails: true },
      orderBy: { id: 'asc' },
    });
    const decisions: PreflightDecision[] = [];
    for (const finding of findings) {
      const matching = events.filter(
        ({ recoveryDetails }) =>
          recoveryDetails &&
          typeof recoveryDetails === 'object' &&
          !Array.isArray(recoveryDetails) &&
          recoveryDetails.findingId === finding.id &&
          recoveryDetails.inspectionRevision === revision,
      );
      if (matching.length !== 1)
        throw new ConflictException({ code: 'RECOVERY_DECISION_REQUIRED' });
      const details = matching[0].recoveryDetails;
      if (!details || typeof details !== 'object' || Array.isArray(details))
        throw new ConflictException({ code: 'RECOVERY_DECISION_REQUIRED' });
      if (details.decision === 'UNABLE_TO_DETERMINE')
        throw new ConflictException({ code: 'RECOVERY_DECISION_UNRESOLVED' });
      if (details.decision !== 'KEEP' && details.decision !== 'REMOVE')
        throw new ConflictException({ code: 'RECOVERY_DECISION_REQUIRED' });
      if (
        (finding.kind !== 'USER_RULE' && finding.kind !== 'BLOCKED_SERVICE') ||
        finding.resolutionState !== 'PENDING'
      )
        throw new ConflictException({ code: 'RECOVERY_FINDINGS_INCONSISTENT' });
      decisions.push({
        findingId: finding.id,
        auditEventId: matching[0].id,
        kind: finding.kind,
        value: finding.value,
        baselineCount: finding.baselineCount,
        observedCount: finding.observedCount,
        decision: details.decision,
      });
    }
    // A plan created after this read makes a concurrent preflight stale.
    const plans = await tx.policyRecoveryExecutionPlan.findMany({
      where: { recoveryAttemptId: attemptId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const signature = {
      attemptId,
      scopeId,
      scopeSelector: scope.networkSelector,
      leaseId: lease.id,
      baseline,
      owned,
      policyContent: lease.policyVersion.content,
      operations: lease.operations,
      inspections,
      snapshotId: snapshot.id,
      observed,
      findings,
      events,
      plans,
    };
    return {
      ownerToken: target.ownerToken,
      leaseId: lease.id,
      snapshotId: snapshot.id,
      scopeSelector: scope.networkSelector,
      baseline,
      observed,
      decisions,
      signature,
    };
  }
}
