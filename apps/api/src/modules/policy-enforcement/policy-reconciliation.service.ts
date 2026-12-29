import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  DomainProbeResult,
  ObservedConfiguration,
  OwnedChanges,
  PolicyVerificationSummary,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { AdGuardPolicyAdapter } from '../../adapters/adguard/adguard-policy.adapter';
import { DnsVerificationService } from '../../adapters/adguard/dns-verification.service';
import { auditPolicyEvent } from '../audit/policy-audit';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import {
  UnsupportedSnapshotVersionError,
  validateObservedConfiguration,
  validateOwnedChanges,
} from './policy-snapshot.validator';

export interface ReconcileApplyParams {
  leaseId: string;
  policyOperationRowId: string;
  operationId: string;
  actorUserId: string;
  retry: boolean;
  blockedVerifyDomain?: string;
  allowedVerifyDomain?: string;
}

export interface ReconcileRestoreParams {
  leaseId: string;
  policyOperationRowId: string;
  operationId: string;
  actorUserId: string;
  retry: boolean;
  blockedVerifyDomain?: string;
  allowedVerifyDomain?: string;
}

export interface ReconciliationOutcome {
  leaseState: string;
  resultState: string;
  verification: PolicyVerificationSummary;
}

/**
 * T16.90 (Reconcile failed apply) & T16.91 (Reconcile failed restore).
 *
 * Compares live AdGuard state with the saved `originalConfiguration` and
 * `ownedChanges`, retries safely without overwriting the baseline or unrelated
 * campus IT rules, or marks the lease `UNRESOLVED` for admin/operator recovery.
 */
@Injectable()
export class PolicyReconciliationService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly adapter: AdGuardPolicyAdapter,
    private readonly dnsVerifier: DnsVerificationService,
    private readonly leases: PolicyLeaseService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  /**
   * T16.90 — Reconcile a failed or partial policy apply without losing
   * `originalConfiguration`.
   */
  async reconcileFailedApply(
    params: ReconcileApplyParams,
  ): Promise<ReconciliationOutcome> {
    const lease = await this.db.policyLease.findUniqueOrThrow({
      where: { id: params.leaseId },
      include: { scope: true, policyVersion: true },
    });
    const op = await this.db.policyOperation.findUniqueOrThrow({
      where: { id: params.policyOperationRowId },
    });

    // TODO(D11): retry ceiling remains provisional under D11.
    const maxRetries = this.config.get<number>('POLICY_MAX_AUTO_RETRIES') ?? 1;

    let ownedChanges: OwnedChanges;
    try {
      // Confirm originalConfiguration is present and valid (never overwritten).
      validateObservedConfiguration(lease.originalConfiguration);
      ownedChanges = validateOwnedChanges(lease.ownedChanges);
    } catch (error) {
      return this.markUnresolved({
        leaseId: lease.id,
        policyOperationRowId: op.id,
        operationId: params.operationId,
        actorUserId: params.actorUserId,
        classroomSessionId: lease.classroomSessionId,
        scopeId: lease.scopeId,
        action: 'RECONCILE_FAILED_APPLY',
        retryCount: op.retryCount,
        reason:
          error instanceof UnsupportedSnapshotVersionError
            ? error.message
            : 'Saved policy snapshot is invalid or missing',
      });
    }

    const compiled = this.adapter.extractPolicyRules(
      lease.policyVersion.content,
    );
    const blockedDomain =
      params.blockedVerifyDomain ?? compiled.blockedDomains[0];
    const allowedDomain =
      params.allowedVerifyDomain ?? compiled.allowedDomains[0];

    let retryCount = op.retryCount;

    try {
      // Step 1: Inspect live AdGuard state first so we know what is actually applied.
      let readBack = await this.adapter.readBackApply(
        ownedChanges,
        lease.scope.networkSelector,
      );
      ownedChanges = await this.leases.updateOwnedChangesApplied(
        lease.id,
        readBack.updatedOwnedChanges,
      );

      // Step 2: If entries are missing and retry is allowed, reset pending entries
      // to `applied: null` before sending and safely re-apply only missing rules.
      if (
        !readBack.verification.passed &&
        params.retry &&
        retryCount < maxRetries
      ) {
        retryCount += 1;
        ownedChanges = await this.leases.resetOwnedChangesForRetry(
          lease.id,
          ownedChanges,
        );
        await this.ownership.updateOperation({
          where: { id: op.id },
          data: { retryCount },
        });

        await this.ownership.beforeMutation();
        await this.adapter.applyOwnedChanges(ownedChanges);
        await this.ownership.updateOperation({
          where: { id: op.id },
          data: { acceptedState: 'ACCEPTED' },
        });

        readBack = await this.adapter.readBackApply(
          ownedChanges,
          lease.scope.networkSelector,
        );
        ownedChanges = await this.leases.updateOwnedChangesApplied(
          lease.id,
          readBack.updatedOwnedChanges,
        );
      }

      if (!readBack.verification.passed) {
        return this.markUnresolved({
          leaseId: lease.id,
          policyOperationRowId: op.id,
          operationId: params.operationId,
          actorUserId: params.actorUserId,
          classroomSessionId: lease.classroomSessionId,
          scopeId: lease.scopeId,
          action: 'RECONCILE_FAILED_APPLY',
          retryCount,
          verification: {
            readBack: readBack.verification,
            blockedDomainCheck: null,
            allowedExceptionCheck: null,
            restoreBaselineMatched: null,
            checkedAt: readBack.verification.checkedAt,
          },
        });
      }

      // Step 3: Read-back passed — verify real DNS behavior (T16.83 & T16.84).
      const blockedCheck = blockedDomain
        ? await this.dnsVerifier.verifyBlockedDomain(blockedDomain, {
            ownedChanges: readBack.updatedOwnedChanges,
          })
        : null;
      const allowedCheck = allowedDomain
        ? await this.dnsVerifier.verifyAllowedException(allowedDomain)
        : null;

      const checksPassed =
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

      if (checksPassed) {
        await this.db.$transaction(async (tx) => {
          await this.ownership.assertCurrentOwner(tx);
          await tx.policyLease.update({
            where: { id: lease.id },
            data: { leaseState: 'VERIFIED' },
          });
          await tx.policyOperation.update({
            where: { id: op.id },
            data: {
              observedState: 'OBSERVED',
              verifiedState: 'VERIFIED',
              resultState: 'COMPLETED',
              retryCount,
              completedAt: now,
              verifiedAt: now,
            },
          });
          await auditPolicyEvent(tx, {
            actorUserId: params.actorUserId,
            action: 'RECONCILE_FAILED_APPLY',
            outcome: 'CONFIRMED',
            classroomSessionId: lease.classroomSessionId,
            scopeId: lease.scopeId,
            operationId: params.operationId,
          });
        });
        return {
          leaseState: 'VERIFIED',
          resultState: 'COMPLETED',
          verification,
        };
      }

      // Read-back matched, but behavioral DNS probe failed -> DEGRADED.
      await this.db.$transaction(async (tx) => {
        await this.ownership.assertCurrentOwner(tx);
        await tx.policyLease.update({
          where: { id: lease.id },
          data: { leaseState: 'DEGRADED' },
        });
        await tx.policyOperation.update({
          where: { id: op.id },
          data: {
            observedState: 'OBSERVED',
            verifiedState: 'FAILED',
            resultState: 'FAILED',
            retryCount,
            completedAt: now,
            verifiedAt: null,
          },
        });
        await auditPolicyEvent(tx, {
          actorUserId: params.actorUserId,
          action: 'RECONCILE_FAILED_APPLY',
          outcome: 'DEGRADED',
          classroomSessionId: lease.classroomSessionId,
          scopeId: lease.scopeId,
          operationId: params.operationId,
        });
      });
      return {
        leaseState: 'DEGRADED',
        resultState: 'FAILED',
        verification,
      };
    } catch {
      return this.markUnresolved({
        leaseId: lease.id,
        policyOperationRowId: op.id,
        operationId: params.operationId,
        actorUserId: params.actorUserId,
        classroomSessionId: lease.classroomSessionId,
        scopeId: lease.scopeId,
        action: 'RECONCILE_FAILED_APPLY',
        retryCount: retryCount + (params.retry ? 1 : 0),
      });
    }
  }

  /**
   * T16.91 — Reconcile a failed policy restore: identify remaining owned
   * changes, retry removing ONLY those owned changes, verify restoration, or
   * surface `UNRESOLVED` for admin/operator recovery.
   */
  async reconcileFailedRestore(
    params: ReconcileRestoreParams,
  ): Promise<ReconciliationOutcome> {
    const lease = await this.db.policyLease.findUniqueOrThrow({
      where: { id: params.leaseId },
      include: { scope: true, policyVersion: true },
    });
    const op = await this.db.policyOperation.findUniqueOrThrow({
      where: { id: params.policyOperationRowId },
    });

    const maxRetries = this.config.get<number>('POLICY_MAX_AUTO_RETRIES') ?? 1;

    let originalConfiguration: ObservedConfiguration;
    let ownedChanges: OwnedChanges;
    try {
      originalConfiguration = validateObservedConfiguration(
        lease.originalConfiguration,
      );
      ownedChanges = validateOwnedChanges(lease.ownedChanges);
    } catch {
      return this.markUnresolved({
        leaseId: lease.id,
        policyOperationRowId: op.id,
        operationId: params.operationId,
        actorUserId: params.actorUserId,
        classroomSessionId: lease.classroomSessionId,
        scopeId: lease.scopeId,
        action: 'RECONCILE_FAILED_RESTORE',
        retryCount: op.retryCount,
      });
    }

    const compiled = this.adapter.extractPolicyRules(
      lease.policyVersion.content,
    );
    const blockedDomain =
      params.blockedVerifyDomain ?? compiled.blockedDomains[0];

    let retryCount = op.retryCount;

    try {
      let readBack = await this.adapter.readBackRestore(
        originalConfiguration,
        ownedChanges,
        lease.scope.networkSelector,
      );
      ownedChanges = await this.leases.updateOwnedChangesApplied(
        lease.id,
        readBack.updatedOwnedChanges,
      );

      // If owned changes remain and retry is allowed, remove only remaining owned entries.
      if (
        !readBack.verification.passed &&
        readBack.verification.remainingOwnedChanges.length > 0 &&
        params.retry &&
        retryCount < maxRetries
      ) {
        retryCount += 1;
        await this.ownership.updateOperation({
          where: { id: op.id },
          data: { retryCount },
        });

        await this.ownership.beforeMutation();
        await this.adapter.restoreOwnedChanges(ownedChanges);
        await this.ownership.updateOperation({
          where: { id: op.id },
          data: { acceptedState: 'ACCEPTED' },
        });

        readBack = await this.adapter.readBackRestore(
          originalConfiguration,
          ownedChanges,
          lease.scope.networkSelector,
        );
        ownedChanges = await this.leases.updateOwnedChangesApplied(
          lease.id,
          readBack.updatedOwnedChanges,
        );
      }

      if (!readBack.verification.passed) {
        return this.markUnresolved({
          leaseId: lease.id,
          policyOperationRowId: op.id,
          operationId: params.operationId,
          actorUserId: params.actorUserId,
          classroomSessionId: lease.classroomSessionId,
          scopeId: lease.scopeId,
          action: 'RECONCILE_FAILED_RESTORE',
          retryCount,
          verification: {
            readBack: readBack.verification,
            blockedDomainCheck: null,
            allowedExceptionCheck: null,
            restoreBaselineMatched: false,
            checkedAt: readBack.verification.checkedAt,
          },
        });
      }

      // Confirm previously blocked domain is reachable again if it was owned by us.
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
      const verification: PolicyVerificationSummary = {
        readBack: readBack.verification,
        blockedDomainCheck: restoredDomainCheck,
        allowedExceptionCheck: null,
        restoreBaselineMatched:
          readBack.verification.passed &&
          (restoredDomainCheck === null || restoredDomainCheck.passed),
        checkedAt: now.toISOString(),
      };

      if (verification.restoreBaselineMatched) {
        await this.db.$transaction(async (tx) => {
          await this.ownership.assertCurrentOwner(tx);
          await tx.policyLease.update({
            where: { id: lease.id },
            data: { leaseState: 'RESTORED' },
          });
          await tx.policyOperation.update({
            where: { id: op.id },
            data: {
              observedState: 'OBSERVED',
              verifiedState: 'VERIFIED',
              resultState: 'COMPLETED',
              retryCount,
              completedAt: now,
              verifiedAt: now,
            },
          });
          await auditPolicyEvent(tx, {
            actorUserId: params.actorUserId,
            action: 'RECONCILE_FAILED_RESTORE',
            outcome: 'CONFIRMED',
            classroomSessionId: lease.classroomSessionId,
            scopeId: lease.scopeId,
            operationId: params.operationId,
          });
        });

        return {
          leaseState: 'RESTORED',
          resultState: 'COMPLETED',
          verification,
        };
      }

      return this.markUnresolved({
        leaseId: lease.id,
        policyOperationRowId: op.id,
        operationId: params.operationId,
        actorUserId: params.actorUserId,
        classroomSessionId: lease.classroomSessionId,
        scopeId: lease.scopeId,
        action: 'RECONCILE_FAILED_RESTORE',
        retryCount,
        verification,
      });
    } catch {
      return this.markUnresolved({
        leaseId: lease.id,
        policyOperationRowId: op.id,
        operationId: params.operationId,
        actorUserId: params.actorUserId,
        classroomSessionId: lease.classroomSessionId,
        scopeId: lease.scopeId,
        action: 'RECONCILE_FAILED_RESTORE',
        retryCount: retryCount + (params.retry ? 1 : 0),
      });
    }
  }

  private async markUnresolved(params: {
    leaseId: string;
    policyOperationRowId: string;
    operationId: string;
    actorUserId: string;
    classroomSessionId: string;
    scopeId: string;
    action: 'RECONCILE_FAILED_APPLY' | 'RECONCILE_FAILED_RESTORE';
    retryCount: number;
    reason?: string;
    verification?: PolicyVerificationSummary;
  }): Promise<ReconciliationOutcome> {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await this.ownership.assertCurrentOwner(tx);
      await tx.policyLease.update({
        where: { id: params.leaseId },
        data: { leaseState: 'UNRESOLVED' },
      });
      await tx.policyOperation.update({
        where: { id: params.policyOperationRowId },
        data: {
          verifiedState: 'UNRESOLVED',
          resultState: 'UNRESOLVED',
          retryCount: params.retryCount,
          completedAt: now,
          verifiedAt: null,
        },
      });
      await auditPolicyEvent(tx, {
        actorUserId: params.actorUserId,
        action: params.action,
        outcome: 'UNRESOLVED',
        classroomSessionId: params.classroomSessionId,
        scopeId: params.scopeId,
        operationId: params.operationId,
      });
    });

    return {
      leaseState: 'UNRESOLVED',
      resultState: 'UNRESOLVED',
      verification: params.verification ?? {
        readBack: null,
        blockedDomainCheck: null,
        allowedExceptionCheck: null,
        restoreBaselineMatched: false,
        checkedAt: now.toISOString(),
      },
    };
  }
}
