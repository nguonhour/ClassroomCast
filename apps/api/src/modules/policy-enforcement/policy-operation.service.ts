import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type {
  ApplyScopePolicyRequest,
  DomainProbeResult,
  ObservedConfiguration,
  OwnedChanges,
  PolicyDesiredSummary,
  PolicyLeaseSummary,
  PolicyOperationRecord,
  PolicyOperationStatusResponse,
  PolicyVerificationSummary,
  ReconcileScopePolicyRequest,
  RestoreScopePolicyRequest,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import {
  AdGuardPolicyAdapter,
  AdGuardProtectionDisabledError,
} from '../../adapters/adguard/adguard-policy.adapter';
import { AdGuardUnavailableError } from '../../adapters/adguard/adguard.client';
import { DnsVerificationService } from '../../adapters/adguard/dns-verification.service';
import { auditPolicyEvent } from '../audit/policy-audit';
import {
  ACTIVE_POLICY_LEASE_STATES,
  PolicyLeaseService,
} from './policy-lease.service';
import { PolicyReconciliationService } from './policy-reconciliation.service';
import {
  CLASSROOM_OPEN,
  refuseIfLeaseClassroomOpen,
} from './classroom-open-guard';
import { isLeaseExpired } from './lease-expiry';
import {
  POLICY_NOT_VERIFIABLE,
  behaviouralVerificationDomain,
} from './profile-verifiability';
import {
  validateObservedConfiguration,
  validateOwnedChanges,
} from './policy-snapshot.validator';
import { derivePolicyStatus } from './policy-status.mapper';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { policyRequestFingerprint } from './policy-request-fingerprint';
import { ADGUARD_MVP_TARGET } from './policy-target';

/** Server-generated operation ID for a teacher's restricted Start (D04). */
export function classStartOperationId(): string {
  return `class-start-${randomUUID()}`;
}

/** Lets `ownership.run` release the target when a closing restore found no work. */
const NOTHING_RESTORED = { lease: { leaseState: 'NONE' } } as const;

/**
 * What happened to a closing (ending or cancelled) classroom's restrictions.
 * Only NOTHING_TO_RESTORE and RESTORED mean no restriction remains.
 */
export type ClosingRestoreOutcome =
  /** The class had no active lease. */
  | 'NOTHING_TO_RESTORE'
  /** Owned changes were removed and restoration was verified. */
  | 'RESTORED'
  /** Another operation or recovery owns the target; nothing was sent. Retry. */
  | 'TARGET_BUSY'
  /** Restoration failed, was ambiguous or was interrupted: recovery decides. */
  | 'UNRESOLVED';

const EMPTY_VERIFICATION: PolicyVerificationSummary = {
  readBack: null,
  blockedDomainCheck: null,
  allowedExceptionCheck: null,
  restoreBaselineMatched: null,
  checkedAt: null,
};

const MAX_CACHED_VERIFICATIONS = 500;

/**
 * Orchestrates policy apply (T16.80), read-back (T16.81), blocked & allowed
 * domain verification (T16.83, T16.84), operation status queries (T16.86),
 * owned-change restoration (T16.88), restoration verification (T16.89), and
 * failure reconciliation (T16.90, T16.91).
 */
@Injectable()
export class PolicyOperationService {
  private readonly verificationCache = new Map<
    string,
    PolicyVerificationSummary
  >();

  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly adapter: AdGuardPolicyAdapter,
    private readonly dnsVerifier: DnsVerificationService,
    private readonly leases: PolicyLeaseService,
    private readonly reconciliation: PolicyReconciliationService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  /**
   * T16.78 + T16.80 + T16.81 + T16.83 + T16.84 + T16.90
   */
  async applyPolicy(
    actorUserId: string,
    scopeId: string,
    input: ApplyScopePolicyRequest,
  ): Promise<PolicyOperationStatusResponse> {
    await this.leases.authorizeScopeRead(actorUserId, scopeId);
    return this.ownership.run(async () =>
      this.restoreIfClassClosed(
        actorUserId,
        scopeId,
        await this.applyOwned(actorUserId, scopeId, input),
      ),
    );
  }

  /**
   * D04 teacher Start (S6 option A; plan sections 3.2 and 3.4). Applies and
   * verifies the classroom's pinned profile for the teacher who owns it.
   *
   * The policy controller cannot reach this method, and the teacher supplies
   * only the classroom: the profile, version, scope, check domain and expiry
   * are read on the server, and the operation ID is server-generated. It
   * reuses the manual APPLY path, so durable ownership, the target lock,
   * idempotency, write fencing, audit and recovery are unchanged; the teacher
   * checks are added at lease acquisition, before any AdGuard write.
   */
  async applyForClassroomStart(
    teacherId: string,
    classroomSessionId: string,
    operationId = classStartOperationId(),
  ): Promise<PolicyOperationStatusResponse> {
    const classroom = await this.db.classroomSession.findFirst({
      where: { id: classroomSessionId, teacherId },
      select: { scopeId: true },
    });
    if (!classroom) {
      throw new NotFoundException({
        code: 'CLASSROOM_NOT_FOUND',
        message: 'Classroom not found',
      });
    }
    const { scopeId } = classroom;
    await this.leases.authorizeScopeRead(teacherId, scopeId);
    return this.ownership.run(async () =>
      this.restoreIfClassClosed(
        teacherId,
        scopeId,
        await this.applyOwned(
          teacherId,
          scopeId,
          { classroomSessionId, operationId },
          { teacherStart: true },
        ),
      ),
    );
  }

  /**
   * An APPLY or reconciliation that finishes after its class began ending or
   * cancelling must not leave the restriction behind. The target is still
   * owned here, so restore the lease before ownership is released. A class
   * that starts closing after this check finds the target busy, keeps ENDING
   * and restores on retry.
   */
  private async restoreIfClassClosed(
    actorUserId: string,
    scopeId: string,
    result: PolicyOperationStatusResponse,
  ): Promise<PolicyOperationStatusResponse> {
    if (!['VERIFIED', 'DEGRADED'].includes(result.lease.leaseState)) {
      return result;
    }
    const { classroomSessionId } = result.lease;
    const classroom = await this.db.classroomSession.findUnique({
      where: { id: classroomSessionId },
      select: { classroomState: true },
    });
    if (!classroom || !['ENDING', 'ENDED'].includes(classroom.classroomState)) {
      return result;
    }
    return (
      (await this.restoreScopePolicy(
        actorUserId,
        scopeId,
        { leaseId: result.lease.id },
        { classroomSessionId },
      )) ?? result
    );
  }

  private async applyOwned(
    actorUserId: string,
    scopeId: string,
    input: ApplyScopePolicyRequest,
    options: { teacherStart?: boolean } = {},
  ): Promise<PolicyOperationStatusResponse> {
    const scope = await this.leases.authorizeScopeRead(actorUserId, scopeId);
    if (scope.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'SCOPE_INACTIVE',
        message: 'Enforcement scope is inactive',
      });
    }

    const classroom = await this.db.classroomSession.findUnique({
      where: { id: input.classroomSessionId },
    });
    if (!classroom || classroom.scopeId !== scopeId) {
      throw new NotFoundException({
        code: 'CLASSROOM_NOT_FOUND',
        message: 'Classroom session was not found on this enforcement scope',
      });
    }
    if (['ENDING', 'ENDED'].includes(classroom.classroomState)) {
      throw new ConflictException({
        code: 'CLASSROOM_ENDED',
        message:
          'Cannot apply network restrictions to a closing or ended classroom',
      });
    }
    if (
      options.teacherStart &&
      (classroom.teacherId !== actorUserId ||
        classroom.classroomState !== 'CREATED' ||
        classroom.openedAt)
    ) {
      throw new ConflictException({
        code: 'CLASSROOM_NOT_STARTABLE',
        message: 'Only an unstarted classroom you own can be started',
      });
    }

    // APPLY enforces the profile the teacher pinned to the class. It never
    // adds restrictions to an unrestricted class or swaps in another profile.
    const targetProfileId = classroom.policyProfileId;
    if (!targetProfileId) {
      throw new BadRequestException({
        code: 'POLICY_PROFILE_REQUIRED',
        message: 'Classroom has no restriction profile selected',
      });
    }
    if (input.policyProfileId && input.policyProfileId !== targetProfileId) {
      throw new ConflictException({
        code: 'POLICY_PROFILE_MISMATCH',
        message:
          "The requested profile is not the classroom's selected profile",
      });
    }

    const profile = await this.db.policyProfile.findUnique({
      where: { id: targetProfileId },
      include: {
        versions: {
          where: { approvals: { some: { scopeId } } },
          orderBy: { versionNumber: 'desc' },
          take: 1,
        },
      },
    });
    if (!profile || profile.status !== 'ACTIVE' || !profile.versions[0]) {
      throw new BadRequestException({
        code: 'INVALID_POLICY_PROFILE',
        message:
          'Select an active restriction profile approved for this network scope',
      });
    }

    const version = profile.versions[0];
    // D04: restricted Start opens a class only on a behavioural check, so a
    // profile without a usable check domain is refused before AdGuard is read
    // or written (TODO(D04 S4); manual APPLY unchanged until S8).
    if (
      options.teacherStart &&
      !behaviouralVerificationDomain(
        version.content,
        this.adapter.extractPolicyRules(version.content),
      )
    ) {
      throw new ConflictException({
        code: POLICY_NOT_VERIFIABLE,
        message:
          'This restriction profile cannot be verified, so the class cannot start with it',
      });
    }
    const operationId = input.operationId?.trim() || `apply-${randomUUID()}`;
    const requestFingerprint = policyRequestFingerprint(
      'APPLY',
      actorUserId,
      scopeId,
      input,
    );
    const leaseDurationMinutes =
      this.config.get<number>('POLICY_LEASE_DURATION_MINUTES') ?? 120;
    const expiresAt = input.expiresAt
      ? new Date(input.expiresAt)
      : new Date(Date.now() + leaseDurationMinutes * 60_000);
    if (
      Number.isNaN(expiresAt.getTime()) ||
      expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException({
        code: 'INVALID_EXPIRES_AT',
        message: 'Policy lease expiresAt must be a valid future timestamp',
      });
    }

    // Check idempotent replay before contacting AdGuard Home.
    const existingOp = await this.findExistingOperationOnScope(
      scopeId,
      operationId,
    );
    if (existingOp) {
      if (
        existingOp.action !== 'APPLY' ||
        existingOp.requestFingerprint !== requestFingerprint
      ) {
        throw new ConflictException({
          code: 'OPERATION_ID_REUSED',
          message:
            'Operation ID was already used for a different policy action',
        });
      }
      if (existingOp.resultState === 'COMPLETED') {
        return this.buildOperationResponse(scopeId, existingOp.id);
      }
      throw new ConflictException({ code: 'POLICY_OPERATION_NOT_REPLAYABLE' });
    }

    // T16.78: Read live baseline configuration BEFORE acquiring lease & mutating.
    const baselineReadStartedAt = new Date();
    let baseline: ObservedConfiguration;
    try {
      baseline = await this.adapter.readBaseline(scope.networkSelector);
    } catch (error) {
      if (error instanceof AdGuardUnavailableError) {
        throw new ServiceUnavailableException({
          code: error.code,
          message: error.message,
        });
      }
      throw error;
    }

    if (!baseline.protectionEnabled || !baseline.filteringEnabled) {
      throw new ConflictException({
        code: 'ADGUARD_PROTECTION_DISABLED',
        message:
          'AdGuard Home protection or filtering is disabled; enable both before applying classroom restrictions',
      });
    }

    const plan = this.adapter.planOwnedChanges(version.content, baseline);
    const { compiled } = plan;
    let { ownedChanges } = plan;

    const acquired = await this.leases.acquireExclusiveLease({
      actorUserId,
      scopeId,
      classroomSessionId: classroom.id,
      policyVersionId: version.id,
      operationId,
      requestFingerprint,
      requestedState: `ENFORCE_VERSION_${version.versionNumber}`,
      originalConfiguration: baseline,
      baselineReadStartedAt,
      ownedChanges,
      expiresAt,
      teacherStart: options.teacherStart,
    });

    if (acquired.replayed && acquired.operation.resultState === 'COMPLETED') {
      return this.buildOperationResponse(scopeId, acquired.operation.id);
    }

    const leaseId = acquired.lease.id;
    const opRowId = acquired.operation.id;

    // T16.80: Apply policy rules to AdGuard Home.
    try {
      if (acquired.replayed) {
        // Send the saved changes, not a new plan: AdGuard may already hold some
        // of them. Clearing `applied` first means a crash after the write can't
        // leave one of our rules marked `false`, which restore would skip.
        ownedChanges = await this.leases.resetOwnedChangesForRetry(
          leaseId,
          validateOwnedChanges(acquired.lease.ownedChanges),
        );
      }
      await this.ownership.beforeMutation();
      await this.adapter.applyOwnedChanges(ownedChanges);
      await this.ownership.updateOperation({
        where: { id: opRowId },
        data: {
          acceptedState: 'ACCEPTED',
          externalOperationReference: `adguard:${scope.networkSelector}`,
        },
      });
    } catch (error) {
      {
        const now = new Date();
        await this.db.$transaction(async (tx) => {
          await this.ownership.assertCurrentOwner(tx);
          await tx.policyLease.update({
            where: { id: leaseId },
            data: { leaseState: 'UNRESOLVED' },
          });
          await tx.policyOperation.update({
            where: { id: opRowId },
            data: {
              acceptedState:
                error instanceof AdGuardProtectionDisabledError
                  ? 'REJECTED'
                  : null,
              resultState: 'UNRESOLVED',
              completedAt: now,
              verifiedAt: null,
            },
          });
          await auditPolicyEvent(tx, {
            actorUserId,
            action: 'APPLY_POLICY',
            outcome: 'UNRESOLVED',
            classroomSessionId: classroom.id,
            scopeId,
            operationId,
          });
        });
        return this.buildOperationResponse(scopeId, opRowId);
      }
    }

    // T16.81: Read back configuration from AdGuard Home.
    let readBack;
    try {
      readBack = await this.adapter.readBackApply(
        ownedChanges,
        scope.networkSelector,
      );
      await this.leases.updateOwnedChangesApplied(
        leaseId,
        readBack.updatedOwnedChanges,
      );
    } catch {
      const reconciled = await this.reconciliation.reconcileFailedApply({
        leaseId,
        policyOperationRowId: opRowId,
        operationId,
        actorUserId,
        retry: true,
        blockedVerifyDomain: input.blockedVerifyDomain,
        allowedVerifyDomain: input.allowedVerifyDomain,
      });
      this.cacheVerification(opRowId, reconciled.verification);
      return this.buildOperationResponse(scopeId, opRowId);
    }

    if (!readBack.verification.passed) {
      const reconciled = await this.reconciliation.reconcileFailedApply({
        leaseId,
        policyOperationRowId: opRowId,
        operationId,
        actorUserId,
        retry: true,
        blockedVerifyDomain: input.blockedVerifyDomain,
        allowedVerifyDomain: input.allowedVerifyDomain,
      });
      this.cacheVerification(opRowId, reconciled.verification);
      return this.buildOperationResponse(scopeId, opRowId);
    }

    await this.ownership.updateOperation({
      where: { id: opRowId },
      data: { observedState: 'OBSERVED' },
    });

    // T16.83 & T16.84: Behavioral DNS checks for blocked domain & allowed exception.
    const blockedDomain =
      input.blockedVerifyDomain ?? compiled.blockedDomains[0];
    const allowedDomain =
      input.allowedVerifyDomain ?? compiled.allowedDomains[0];

    const blockedCheck: DomainProbeResult | null = blockedDomain
      ? await this.dnsVerifier.verifyBlockedDomain(blockedDomain, {
          ownedChanges: readBack.updatedOwnedChanges,
        })
      : null;
    const allowedCheck: DomainProbeResult | null = allowedDomain
      ? await this.dnsVerifier.verifyAllowedException(allowedDomain)
      : null;

    const allChecksPassed =
      (blockedCheck === null || blockedCheck.passed) &&
      (allowedCheck === null || allowedCheck.passed);

    const now = new Date();
    const verification: PolicyVerificationSummary = {
      readBack: readBack.verification,
      blockedDomainCheck: blockedCheck,
      allowedExceptionCheck: allowedCheck,
      restoreBaselineMatched: null,
      checkedAt: now.toISOString(),
    };
    this.cacheVerification(opRowId, verification);

    if (allChecksPassed) {
      await this.db.$transaction(async (tx) => {
        await this.ownership.assertCurrentOwner(tx);
        await tx.policyLease.update({
          where: { id: leaseId },
          data: { leaseState: 'VERIFIED' },
        });
        await tx.policyOperation.update({
          where: { id: opRowId },
          data: {
            verifiedState: 'VERIFIED',
            resultState: 'COMPLETED',
            completedAt: now,
            verifiedAt: now,
          },
        });
        await auditPolicyEvent(tx, {
          actorUserId,
          action: 'VERIFY_POLICY',
          outcome: 'CONFIRMED',
          classroomSessionId: classroom.id,
          scopeId,
          operationId,
        });
      });
    } else {
      await this.db.$transaction(async (tx) => {
        await this.ownership.assertCurrentOwner(tx);
        await tx.policyLease.update({
          where: { id: leaseId },
          data: { leaseState: 'DEGRADED' },
        });
        await tx.policyOperation.update({
          where: { id: opRowId },
          data: {
            verifiedState: 'FAILED',
            resultState: 'FAILED',
            completedAt: now,
            verifiedAt: null,
          },
        });
        await auditPolicyEvent(tx, {
          actorUserId,
          action: 'VERIFY_POLICY',
          outcome: 'DEGRADED',
          classroomSessionId: classroom.id,
          scopeId,
          operationId,
        });
      });
    }

    return this.buildOperationResponse(scopeId, opRowId);
  }

  /**
   * T16.88 + T16.89 + T16.91 — Restore ONLY ClassroomCast-owned changes on the
   * active/unresolved lease and verify restoration before marking `RESTORED`.
   */
  async restorePolicy(
    actorUserId: string,
    scopeId: string,
    input: RestoreScopePolicyRequest = {},
  ): Promise<PolicyOperationStatusResponse> {
    await this.leases.authorizeScopeRead(actorUserId, scopeId);
    const restored = await this.ownership.run(async () => {
      const result = await this.restoreScopePolicy(actorUserId, scopeId, input);
      if (!result)
        throw new NotFoundException({ code: 'ACTIVE_LEASE_NOT_FOUND' });
      return result;
    });
    return restored;
  }

  /**
   * Restores the closing classroom's own lease, if it has one, under the same
   * durable target ownership as a manual restore. A class with no active lease
   * never contends for the shared AdGuard target, so ending an unrestricted
   * class is unaffected. The class is already ENDING or ENDED, and lease
   * acquisition refuses such classes, so no lease can appear after the check.
   *
   * Never retries by itself: a busy target sends nothing to AdGuard and the
   * caller keeps the class ENDING for a retry, and a failed or ambiguous
   * restoration leaves the lease and the target UNRESOLVED for recovery.
   */
  async restoreClosingClassroom(
    actorUserId: string,
    scopeId: string,
    classroomSessionId: string,
  ): Promise<ClosingRestoreOutcome> {
    const leases = await this.db.policyLease.count({
      where: {
        scopeId,
        classroomSessionId,
        leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
      },
    });
    if (!leases) return 'NOTHING_TO_RESTORE';
    let result: { lease: { leaseState: string } };
    try {
      result = await this.ownership.run(
        async () =>
          (await this.restoreScopePolicy(
            actorUserId,
            scopeId,
            {},
            { classroomSessionId, teacherId: actorUserId },
          )) ?? NOTHING_RESTORED,
      );
    } catch (error) {
      const code =
        error instanceof ConflictException
          ? (error.getResponse() as { code?: unknown }).code
          : undefined;
      if (code === 'ADGUARD_TARGET_BUSY') {
        // Busy for now, or quarantined until operator recovery finishes.
        const target = await this.db.policyTargetOwnership.findUnique({
          where: { targetKey: ADGUARD_MVP_TARGET },
          select: { state: true },
        });
        return target?.state === 'UNRESOLVED' ? 'UNRESOLVED' : 'TARGET_BUSY';
      }
      if (code === 'ADGUARD_TARGET_UNRESOLVED') return 'UNRESOLVED';
      throw error;
    }
    if (result.lease.leaseState === 'RESTORED') return 'RESTORED';
    if (result.lease.leaseState === 'NONE') return 'NOTHING_TO_RESTORE';
    return 'UNRESOLVED';
  }

  private async restoreScopePolicy(
    actorUserId: string,
    scopeId: string,
    input: RestoreScopePolicyRequest,
    /**
     * Restores a closing class's lease. `teacherId` is set when the class's
     * own teacher ends or cancels it; without it, the caller already owns the
     * target for an operation on this class (an APPLY that finished late).
     */
    closing?: { classroomSessionId: string; teacherId?: string },
  ): Promise<PolicyOperationStatusResponse | undefined> {
    const closingClassroomId = closing?.classroomSessionId;
    const operationId = input.operationId?.trim() || `restore-${randomUUID()}`;
    const requestFingerprint = policyRequestFingerprint(
      'RESTORE',
      actorUserId,
      scopeId,
      input,
    );
    const previous = await this.findExistingOperationOnScope(
      scopeId,
      operationId,
    );
    if (previous) {
      if (
        previous.action !== 'RESTORE' ||
        previous.requestFingerprint !== requestFingerprint
      ) {
        throw new ConflictException({ code: 'OPERATION_ID_REUSED' });
      }
      if (previous.resultState !== 'COMPLETED') {
        throw new ConflictException({
          code: 'POLICY_OPERATION_NOT_REPLAYABLE',
        });
      }
      return this.buildOperationResponse(scopeId, previous.id);
    }

    let interruptedOperationId: string | undefined;
    const prep = await this.db.$transaction(async (tx) => {
      await this.ownership.assertCurrentOwner(tx);
      // The closing path is started by the class's own teacher and checked
      // against the class below; a manual restore needs the scope grant.
      const scope = closingClassroomId
        ? await this.leases.lockScope(tx, scopeId)
        : await this.leases.lockAndAuthorizeScope(tx, actorUserId, scopeId, {
            allowInactiveForRecovery: true,
          });
      if (
        closingClassroomId &&
        !(await tx.classroomSession.count({
          where: {
            id: closingClassroomId,
            scopeId,
            ...(closing?.teacherId ? { teacherId: closing.teacherId } : {}),
            classroomState: { in: ['ENDING', 'ENDED'] },
          },
        }))
      ) {
        throw new NotFoundException({ code: 'CLASSROOM_NOT_FOUND' });
      }

      const lease = input.leaseId
        ? await tx.policyLease.findFirst({
            where: {
              id: input.leaseId,
              scopeId,
              ...(closingClassroomId
                ? { classroomSessionId: closingClassroomId }
                : {}),
            },
            include: { policyVersion: true },
          })
        : await tx.policyLease.findFirst({
            where: {
              scopeId,
              classroomSessionId: closingClassroomId,
              leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
            },
            orderBy: { createdAt: 'desc' },
            include: { policyVersion: true },
          });

      if (!lease && closingClassroomId) return null;
      if (!lease) {
        throw new NotFoundException({
          code: 'ACTIVE_LEASE_NOT_FOUND',
          message: 'No active or unresolved policy lease found on this scope',
        });
      }
      // D04 item 9: a manual restore never removes an open class's
      // restrictions. The closing path is already limited to ENDING/ENDED.
      if (!closingClassroomId)
        await refuseIfLeaseClassroomOpen(tx, lease.id, CLASSROOM_OPEN);

      if (lease.leaseState === 'UNRESOLVED') {
        throw new ConflictException({
          code: 'ADGUARD_TARGET_UNRESOLVED',
          message: 'The AdGuard target requires authorized emergency recovery',
        });
      }

      const existingOp = await tx.policyOperation.findUnique({
        where: {
          policyLeaseId_operationId: {
            policyLeaseId: lease.id,
            operationId,
          },
        },
      });
      if (existingOp) {
        if (
          existingOp.action !== 'RESTORE' ||
          existingOp.requestFingerprint !== requestFingerprint
        ) {
          throw new ConflictException({
            code: 'OPERATION_ID_REUSED',
            message:
              'Operation ID was already used for a different policy action',
          });
        }
        if (existingOp.resultState !== 'COMPLETED') {
          throw new ConflictException({
            code: 'POLICY_OPERATION_NOT_REPLAYABLE',
          });
        }
        return {
          scope,
          lease,
          operation: existingOp,
          replayed: existingOp.resultState === 'COMPLETED',
        };
      }

      if (lease.leaseState === 'RESTORED') {
        const latestRestore = await tx.policyOperation.findFirst({
          where: { policyLeaseId: lease.id, action: 'RESTORE' },
          orderBy: { requestedAt: 'desc' },
        });
        if (latestRestore && latestRestore.resultState === 'COMPLETED') {
          return { scope, lease, operation: latestRestore, replayed: true };
        }
      }

      if (closingClassroomId) {
        // This call owns the target, so no operation on this lease can still
        // be running: a PENDING one was interrupted and its effect on AdGuard
        // is unknown. Never treat it as restored. Quarantine it, as the
        // startup check does, so the target stays owned for recovery.
        const interrupted = await tx.policyOperation.findMany({
          where: { policyLeaseId: lease.id, resultState: 'PENDING' },
          orderBy: { requestedAt: 'desc' },
          select: { id: true, operationId: true },
        });
        if (interrupted.length) {
          await tx.policyLease.update({
            where: { id: lease.id },
            data: { leaseState: 'UNRESOLVED' },
          });
          await tx.policyOperation.updateMany({
            where: { id: { in: interrupted.map(({ id }) => id) } },
            data: {
              resultState: 'UNRESOLVED',
              verifiedState: 'UNRESOLVED',
              verifiedAt: null,
              completedAt: new Date(),
            },
          });
          await auditPolicyEvent(tx, {
            actorUserId,
            action: 'RESTORE_POLICY',
            outcome: 'UNRESOLVED',
            classroomSessionId: lease.classroomSessionId,
            scopeId,
            operationId: interrupted[0].operationId,
          });
          interruptedOperationId = interrupted[0].id;
          return null;
        }
      }

      await tx.policyLease.update({
        where: { id: lease.id },
        data: { leaseState: 'RESTORING' },
      });

      const operation = await tx.policyOperation.create({
        data: {
          policyLeaseId: lease.id,
          operationId,
          requestFingerprint,
          action: 'RESTORE',
          requestedState: 'RESTORE_BASELINE',
          resultState: 'PENDING',
          retryCount: 0,
        },
      });

      return { scope, lease, operation, replayed: false };
    });

    if (interruptedOperationId) {
      return this.buildOperationResponse(scopeId, interruptedOperationId);
    }
    if (!prep) return undefined;
    if (prep.replayed) {
      return this.buildOperationResponse(scopeId, prep.operation.id);
    }

    const leaseId = prep.lease.id;
    const opRowId = prep.operation.id;

    let originalConfiguration: ObservedConfiguration;
    let ownedChanges: OwnedChanges;
    try {
      originalConfiguration = validateObservedConfiguration(
        prep.lease.originalConfiguration,
      );
      ownedChanges = validateOwnedChanges(prep.lease.ownedChanges);
    } catch {
      const reconciled = await this.reconciliation.reconcileFailedRestore({
        leaseId,
        policyOperationRowId: opRowId,
        operationId,
        actorUserId,
        retry: false,
        blockedVerifyDomain: input.blockedVerifyDomain,
        allowedVerifyDomain: input.allowedVerifyDomain,
      });
      this.cacheVerification(opRowId, reconciled.verification);
      return this.buildOperationResponse(scopeId, opRowId);
    }

    // T16.88: Remove only ClassroomCast's recorded ownedChanges.
    try {
      await this.ownership.beforeMutation();
      await this.adapter.restoreOwnedChanges(ownedChanges);
      await this.ownership.updateOperation({
        where: { id: opRowId },
        data: {
          acceptedState: 'ACCEPTED',
          externalOperationReference: `adguard:${prep.scope.networkSelector}`,
        },
      });
    } catch {
      {
        await this.db.$transaction(async (tx) => {
          await this.ownership.assertCurrentOwner(tx);
          await tx.policyLease.update({
            where: { id: leaseId },
            data: { leaseState: 'UNRESOLVED' },
          });
          await tx.policyOperation.update({
            where: { id: opRowId },
            data: { resultState: 'UNRESOLVED', verifiedAt: null },
          });
          await auditPolicyEvent(tx, {
            actorUserId,
            action: 'RESTORE_POLICY',
            outcome: 'UNRESOLVED',
            classroomSessionId: prep.lease.classroomSessionId,
            scopeId,
            operationId,
          });
        });
        return this.buildOperationResponse(scopeId, opRowId);
      }
    }

    // T16.89: Read back and verify target matches pre-class baseline (preserving IT rules).
    let readBack;
    try {
      readBack = await this.adapter.readBackRestore(
        originalConfiguration,
        ownedChanges,
        prep.scope.networkSelector,
      );
      await this.leases.updateOwnedChangesApplied(
        leaseId,
        readBack.updatedOwnedChanges,
      );
    } catch {
      const reconciled = await this.reconciliation.reconcileFailedRestore({
        leaseId,
        policyOperationRowId: opRowId,
        operationId,
        actorUserId,
        retry: true,
        blockedVerifyDomain: input.blockedVerifyDomain,
        allowedVerifyDomain: input.allowedVerifyDomain,
      });
      this.cacheVerification(opRowId, reconciled.verification);
      return this.buildOperationResponse(scopeId, opRowId);
    }

    if (!readBack.verification.passed) {
      const reconciled = await this.reconciliation.reconcileFailedRestore({
        leaseId,
        policyOperationRowId: opRowId,
        operationId,
        actorUserId,
        retry: true,
        blockedVerifyDomain: input.blockedVerifyDomain,
        allowedVerifyDomain: input.allowedVerifyDomain,
      });
      this.cacheVerification(opRowId, reconciled.verification);
      return this.buildOperationResponse(scopeId, opRowId);
    }

    await this.ownership.updateOperation({
      where: { id: opRowId },
      data: { observedState: 'OBSERVED' },
    });

    const compiled = this.adapter.extractPolicyRules(
      prep.lease.policyVersion.content,
    );
    const blockedDomain =
      input.blockedVerifyDomain ?? compiled.blockedDomains[0];

    let restoredDomainCheck: DomainProbeResult | null = null;
    if (
      blockedDomain &&
      ownedChanges.changes.some(
        (c) => c.kind === 'USER_RULE' && c.value === `||${blockedDomain}^`,
      )
    ) {
      restoredDomainCheck =
        await this.dnsVerifier.verifyAllowedException(blockedDomain);
    }

    const now = new Date();
    const restoreVerified =
      readBack.verification.passed &&
      (restoredDomainCheck === null || restoredDomainCheck.passed);

    const verification: PolicyVerificationSummary = {
      readBack: readBack.verification,
      blockedDomainCheck: restoredDomainCheck,
      allowedExceptionCheck: null,
      restoreBaselineMatched: restoreVerified,
      checkedAt: now.toISOString(),
    };
    this.cacheVerification(opRowId, verification);

    if (restoreVerified) {
      await this.db.$transaction(async (tx) => {
        await this.ownership.assertCurrentOwner(tx);
        await tx.policyLease.update({
          where: { id: leaseId },
          data: { leaseState: 'RESTORED' },
        });
        await tx.policyOperation.update({
          where: { id: opRowId },
          data: {
            verifiedState: 'VERIFIED',
            resultState: 'COMPLETED',
            completedAt: now,
            verifiedAt: now,
          },
        });
        await auditPolicyEvent(tx, {
          actorUserId,
          action: 'VERIFY_POLICY_RESTORATION',
          outcome: 'CONFIRMED',
          classroomSessionId: prep.lease.classroomSessionId,
          scopeId,
          operationId,
        });
      });
      return this.buildOperationResponse(scopeId, opRowId);
    }

    const reconciled = await this.reconciliation.reconcileFailedRestore({
      leaseId,
      policyOperationRowId: opRowId,
      operationId,
      actorUserId,
      retry: true,
      blockedVerifyDomain: input.blockedVerifyDomain,
      allowedVerifyDomain: input.allowedVerifyDomain,
    });
    this.cacheVerification(opRowId, reconciled.verification);
    return this.buildOperationResponse(scopeId, opRowId);
  }

  /**
   * Explicit operator/admin reconciliation endpoint for failed apply (T16.90)
   * or failed restore (T16.91).
   */
  async reconcilePolicy(
    actorUserId: string,
    scopeId: string,
    input: ReconcileScopePolicyRequest = {},
  ): Promise<PolicyOperationStatusResponse> {
    await this.leases.authorizeScopeRead(actorUserId, scopeId);
    return this.ownership.run(async () =>
      this.restoreIfClassClosed(
        actorUserId,
        scopeId,
        await this.reconcileOwned(actorUserId, scopeId, input),
      ),
    );
  }

  private async reconcileOwned(
    actorUserId: string,
    scopeId: string,
    input: ReconcileScopePolicyRequest,
  ): Promise<PolicyOperationStatusResponse> {
    const operationId =
      input.operationId?.trim() || `reconcile-${randomUUID()}`;
    const retry = input.retry ?? true;
    const requestFingerprint = policyRequestFingerprint(
      'RECONCILE',
      actorUserId,
      scopeId,
      input,
    );
    const previous = await this.findExistingOperationOnScope(
      scopeId,
      operationId,
    );
    if (previous) {
      if (
        !previous.action.startsWith('RECONCILE_') ||
        previous.requestFingerprint !== requestFingerprint
      ) {
        throw new ConflictException({ code: 'OPERATION_ID_REUSED' });
      }
      if (previous.resultState !== 'COMPLETED') {
        throw new ConflictException({
          code: 'POLICY_OPERATION_NOT_REPLAYABLE',
        });
      }
      return this.buildOperationResponse(scopeId, previous.id);
    }

    const prep = await this.db.$transaction(async (tx) => {
      await this.ownership.assertCurrentOwner(tx);
      await this.leases.lockAndAuthorizeScope(tx, actorUserId, scopeId, {
        allowInactiveForRecovery: true,
      });

      const lease = input.leaseId
        ? await tx.policyLease.findFirst({
            where: { id: input.leaseId, scopeId },
            include: {
              classroomSession: { select: { classroomState: true } },
              operations: { orderBy: { requestedAt: 'desc' } },
            },
          })
        : await tx.policyLease.findFirst({
            where: {
              scopeId,
              leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
            },
            orderBy: { createdAt: 'desc' },
            include: {
              classroomSession: { select: { classroomState: true } },
              operations: { orderBy: { requestedAt: 'desc' } },
            },
          });

      if (!lease) {
        throw new NotFoundException({
          code: 'ACTIVE_LEASE_NOT_FOUND',
          message: 'No active or unresolved policy lease found on this scope',
        });
      }

      if (lease.leaseState === 'UNRESOLVED') {
        throw new ConflictException({
          code: 'ADGUARD_TARGET_UNRESOLVED',
          message: 'The AdGuard target requires authorized emergency recovery',
        });
      }

      // Once a lease has entered restoration, reconciliation always completes restoration.
      const isRestoreFlow =
        lease.leaseState === 'RESTORING' ||
        ['ENDING', 'ENDED'].includes(lease.classroomSession.classroomState) ||
        lease.operations.some(
          (o) => o.action === 'RESTORE' || o.action === 'RECONCILE_RESTORE',
        );
      const action = isRestoreFlow ? 'RECONCILE_RESTORE' : 'RECONCILE_APPLY';
      // D04: a restoring reconciliation never removes an open class's
      // restrictions. Reconciling a failed APPLY (adding them back) is allowed.
      if (isRestoreFlow)
        await refuseIfLeaseClassroomOpen(tx, lease.id, CLASSROOM_OPEN);

      const existingOp = await tx.policyOperation.findUnique({
        where: {
          policyLeaseId_operationId: {
            policyLeaseId: lease.id,
            operationId,
          },
        },
      });
      if (existingOp) {
        if (
          existingOp.action !== action ||
          existingOp.requestFingerprint !== requestFingerprint
        ) {
          throw new ConflictException({
            code: 'OPERATION_ID_REUSED',
            message:
              'Operation ID was already used for a different policy action',
          });
        }
        if (existingOp.resultState !== 'COMPLETED') {
          throw new ConflictException({
            code: 'POLICY_OPERATION_NOT_REPLAYABLE',
          });
        }
        return {
          lease,
          operation: existingOp,
          isRestoreFlow,
          replayed: existingOp.resultState === 'COMPLETED',
        };
      }

      const operation = await tx.policyOperation.create({
        data: {
          policyLeaseId: lease.id,
          operationId,
          requestFingerprint,
          action,
          requestedState: isRestoreFlow
            ? 'RECONCILE_RESTORE_BASELINE'
            : 'RECONCILE_APPLY_POLICY',
          resultState: 'PENDING',
          retryCount: 0,
        },
      });

      return { lease, operation, isRestoreFlow, replayed: false };
    });

    if (prep.replayed) {
      return this.buildOperationResponse(scopeId, prep.operation.id);
    }

    const result = prep.isRestoreFlow
      ? await this.reconciliation.reconcileFailedRestore({
          leaseId: prep.lease.id,
          policyOperationRowId: prep.operation.id,
          operationId,
          actorUserId,
          retry,
          blockedVerifyDomain: input.blockedVerifyDomain,
          allowedVerifyDomain: input.allowedVerifyDomain,
        })
      : await this.reconciliation.reconcileFailedApply({
          leaseId: prep.lease.id,
          policyOperationRowId: prep.operation.id,
          operationId,
          actorUserId,
          retry,
          blockedVerifyDomain: input.blockedVerifyDomain,
          allowedVerifyDomain: input.allowedVerifyDomain,
        });

    this.cacheVerification(prep.operation.id, result.verification);
    return this.buildOperationResponse(scopeId, prep.operation.id);
  }

  /**
   * T16.86 — Scope-level policy operation status API exposing separate desired,
   * applying, verified, degraded, failed, restoring, restored, and unresolved
   * states for the UI.
   */
  async getScopeStatus(
    actorUserId: string,
    scopeId: string,
  ): Promise<ScopePolicyStatusResponse> {
    const scope = await this.leases.authorizeScopeRead(actorUserId, scopeId);

    const activeLease = await this.db.policyLease.findFirst({
      where: {
        scopeId,
        leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        policyVersion: { include: { profile: true } },
        operations: { orderBy: { requestedAt: 'desc' }, take: 1 },
      },
    });

    const latestLease =
      activeLease ??
      (await this.db.policyLease.findFirst({
        where: { scopeId },
        orderBy: { createdAt: 'desc' },
        include: {
          policyVersion: { include: { profile: true } },
          operations: { orderBy: { requestedAt: 'desc' }, take: 1 },
        },
      }));

    // If there is no active lease, check whether an active classroom on this
    // scope has a desired policy profile waiting to be applied.
    const activeClassroom = await this.db.classroomSession.findFirst({
      where: {
        scopeId,
        classroomState: { in: ['CREATED', 'OPEN', 'ENDING'] },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        policyProfile: {
          include: {
            versions: {
              where: { approvals: { some: { scopeId } } },
              orderBy: { versionNumber: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!latestLease) {
      const desired =
        activeClassroom?.policyProfile &&
        activeClassroom.policyProfile.versions[0]
          ? {
              classroomSessionId: activeClassroom.id,
              policyProfileId: activeClassroom.policyProfile.id,
              policyProfileName: activeClassroom.policyProfile.name,
              policyVersionId: activeClassroom.policyProfile.versions[0].id,
              versionNumber:
                activeClassroom.policyProfile.versions[0].versionNumber,
              originalConfiguration: null,
              ownedChanges: null,
            }
          : null;

      const projection = derivePolicyStatus({
        leaseState: null,
        operation: null,
        hasDesiredProfile: Boolean(desired),
        targetOwnership: await this.targetOwnershipState(),
      });

      return {
        scopeId: scope.id,
        scopeName: scope.name,
        adapterType: scope.adapterType,
        networkSelector: scope.networkSelector,
        uiStatus: projection.uiStatus,
        statusFlags: projection.statusFlags,
        desired,
        lease: null,
        latestOperation: null,
        verification: EMPTY_VERIFICATION,
      };
    }

    const latestOpRow = latestLease.operations[0] ?? null;
    const latestOperation = latestOpRow
      ? this.toOperationRecord(latestOpRow)
      : null;

    // If the last lease was RESTORED for an earlier classroom, and a newer
    // active classroom has a desired profile awaiting apply, surface DESIRED.
    const hasNewDesiredClassroom =
      latestLease.leaseState === 'RESTORED' &&
      activeClassroom &&
      activeClassroom.id !== latestLease.classroomSessionId &&
      Boolean(activeClassroom.policyProfile?.versions[0]);

    if (hasNewDesiredClassroom && activeClassroom?.policyProfile?.versions[0]) {
      const desired: PolicyDesiredSummary = {
        classroomSessionId: activeClassroom.id,
        policyProfileId: activeClassroom.policyProfile.id,
        policyProfileName: activeClassroom.policyProfile.name,
        policyVersionId: activeClassroom.policyProfile.versions[0].id,
        versionNumber: activeClassroom.policyProfile.versions[0].versionNumber,
        originalConfiguration: null,
        ownedChanges: null,
      };
      const projection = derivePolicyStatus({
        leaseState: null,
        operation: null,
        hasDesiredProfile: true,
        targetOwnership: await this.targetOwnershipState(),
      });
      return {
        scopeId: scope.id,
        scopeName: scope.name,
        adapterType: scope.adapterType,
        networkSelector: scope.networkSelector,
        uiStatus: projection.uiStatus,
        statusFlags: projection.statusFlags,
        desired,
        lease: null,
        latestOperation,
        verification: EMPTY_VERIFICATION,
      };
    }

    const projection = derivePolicyStatus({
      leaseState: latestLease.leaseState,
      operation: latestOperation,
      hasDesiredProfile: true,
      targetOwnership: await this.targetOwnershipState(),
    });

    return {
      scopeId: scope.id,
      scopeName: scope.name,
      adapterType: scope.adapterType,
      networkSelector: scope.networkSelector,
      uiStatus: projection.uiStatus,
      statusFlags: projection.statusFlags,
      desired: this.toDesiredSummary(latestLease),
      lease: this.toLeaseSummary(latestLease),
      latestOperation,
      verification: latestOpRow
        ? (this.verificationCache.get(latestOpRow.id) ?? EMPTY_VERIFICATION)
        : EMPTY_VERIFICATION,
      leaseExpired: isLeaseExpired(latestLease),
    };
  }

  /**
   * T16.86 — Fetch status for a specific `operationId` on a scope.
   */
  async getOperationStatus(
    actorUserId: string,
    scopeId: string,
    operationId: string,
  ): Promise<PolicyOperationStatusResponse> {
    await this.leases.authorizeScopeRead(actorUserId, scopeId);
    const op = await this.findExistingOperationOnScope(scopeId, operationId);
    if (!op) {
      throw new NotFoundException({
        code: 'POLICY_OPERATION_NOT_FOUND',
        message: 'Policy operation was not found on this scope',
      });
    }
    return this.buildOperationResponse(scopeId, op.id);
  }

  private async findExistingOperationOnScope(
    scopeId: string,
    operationId: string,
  ) {
    return this.db.policyOperation.findFirst({
      where: {
        operationId,
        policyLease: { scopeId },
      },
      orderBy: { requestedAt: 'desc' },
    });
  }

  /** The shared target's durable ownership state; null when it is free. */
  private async targetOwnershipState(): Promise<string | null> {
    const row = await this.db.policyTargetOwnership.findUnique({
      where: { targetKey: ADGUARD_MVP_TARGET },
      select: { state: true },
    });
    return row?.state ?? null;
  }

  private async buildOperationResponse(
    scopeId: string,
    policyOperationRowId: string,
  ): Promise<PolicyOperationStatusResponse> {
    const op = await this.db.policyOperation.findUniqueOrThrow({
      where: { id: policyOperationRowId },
      include: {
        policyLease: {
          include: {
            policyVersion: { include: { profile: true } },
          },
        },
      },
    });

    const operation = this.toOperationRecord(op);
    const projection = derivePolicyStatus({
      leaseState: op.policyLease.leaseState,
      operation,
      hasDesiredProfile: true,
      targetOwnership: await this.targetOwnershipState(),
    });

    return {
      scopeId,
      uiStatus: projection.uiStatus,
      statusFlags: projection.statusFlags,
      desired: this.toDesiredSummary(op.policyLease),
      lease: this.toLeaseSummary(op.policyLease),
      operation,
      verification: this.verificationCache.get(op.id) ?? EMPTY_VERIFICATION,
    };
  }

  private toDesiredSummary(lease: {
    classroomSessionId: string;
    policyVersionId: string;
    originalConfiguration: unknown;
    ownedChanges: unknown;
    policyVersion: {
      versionNumber: number;
      profile: { id: string; name: string };
    };
  }): PolicyDesiredSummary {
    let originalConfiguration: ObservedConfiguration | null = null;
    if (lease.originalConfiguration !== null) {
      try {
        originalConfiguration = validateObservedConfiguration(
          lease.originalConfiguration,
        );
      } catch {
        originalConfiguration = null;
      }
    }

    let ownedChanges: OwnedChanges | null = null;
    if (lease.ownedChanges !== null) {
      try {
        ownedChanges = validateOwnedChanges(lease.ownedChanges);
      } catch {
        ownedChanges = null;
      }
    }

    return {
      classroomSessionId: lease.classroomSessionId,
      policyProfileId: lease.policyVersion.profile.id,
      policyProfileName: lease.policyVersion.profile.name,
      policyVersionId: lease.policyVersionId,
      versionNumber: lease.policyVersion.versionNumber,
      originalConfiguration,
      ownedChanges,
    };
  }

  private toLeaseSummary(lease: {
    id: string;
    classroomSessionId: string;
    scopeId: string;
    policyVersionId: string;
    leaseState: string;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
  }): PolicyLeaseSummary {
    return {
      id: lease.id,
      classroomSessionId: lease.classroomSessionId,
      scopeId: lease.scopeId,
      policyVersionId: lease.policyVersionId,
      leaseState: lease.leaseState,
      expiresAt: lease.expiresAt.toISOString(),
      createdAt: lease.createdAt.toISOString(),
      updatedAt: lease.updatedAt.toISOString(),
    };
  }

  private toOperationRecord(op: {
    id: string;
    policyLeaseId: string;
    operationId: string;
    action: string;
    requestedState: string;
    acceptedState: string | null;
    observedState: string | null;
    verifiedState: string | null;
    resultState: string;
    retryCount: number;
    requestedAt: Date;
    completedAt: Date | null;
    verifiedAt: Date | null;
    externalOperationReference: string | null;
  }): PolicyOperationRecord {
    return {
      id: op.id,
      policyLeaseId: op.policyLeaseId,
      operationId: op.operationId,
      action: op.action,
      requestedState: op.requestedState,
      acceptedState: op.acceptedState,
      observedState: op.observedState,
      verifiedState: op.verifiedState,
      resultState: op.resultState,
      retryCount: op.retryCount,
      requestedAt: op.requestedAt.toISOString(),
      completedAt: op.completedAt?.toISOString() ?? null,
      verifiedAt: op.verifiedAt?.toISOString() ?? null,
      externalOperationReference: op.externalOperationReference,
    };
  }

  private cacheVerification(
    operationRowId: string,
    summary: PolicyVerificationSummary,
  ): void {
    if (this.verificationCache.size >= MAX_CACHED_VERIFICATIONS) {
      const oldestKey = this.verificationCache.keys().next().value;
      if (oldestKey) {
        this.verificationCache.delete(oldestKey);
      }
    }
    this.verificationCache.set(operationRowId, summary);
  }
}
