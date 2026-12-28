import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ObservedConfiguration,
  OwnedChanges,
  PolicyLeaseState,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { auditPolicyEvent } from '../audit/policy-audit';
import {
  assertOwnedChangesIdentityUnchanged,
  validateObservedConfiguration,
  validateOwnedChanges,
} from './policy-snapshot.validator';

// TODO(D06, D27): active lease states occupy the scope until restoration is
// verified (`RESTORED`). Physical partial unique index awaits final D27 state
// vocabulary; we enforce exclusivity via row-level locking on enforcement_scopes.
export const ACTIVE_POLICY_LEASE_STATES: readonly PolicyLeaseState[] = [
  'APPLYING',
  'VERIFIED',
  'DEGRADED',
  'RESTORING',
  'UNRESOLVED',
];

export interface LockedScopeRow {
  id: string;
  name: string;
  adapterType: string;
  networkSelector: string;
  status: string;
}

export interface AcquireLeaseInput {
  actorUserId: string;
  scopeId: string;
  classroomSessionId: string;
  policyVersionId: string;
  operationId: string;
  requestedState: string;
  originalConfiguration: ObservedConfiguration;
  /** Taken just before `originalConfiguration` was read. */
  baselineReadStartedAt: Date;
  ownedChanges: OwnedChanges;
  expiresAt: Date;
}

@Injectable()
export class PolicyLeaseService implements OnApplicationBootstrap {
  constructor(private readonly db: PrismaService) {}

  // The portable deployment runs one API process against this database.
  // At bootstrap there are no in-flight requests from this process.
  async onApplicationBootstrap(): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const interrupted = await tx.policyLease.findMany({
        where: {
          leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
          OR: [
            { leaseState: { in: ['APPLYING', 'RESTORING'] } },
            { operations: { some: { resultState: 'PENDING' } } },
            {
              classroomSession: { classroomState: { in: ['ENDING', 'ENDED'] } },
            },
          ],
        },
        select: { id: true },
      });
      if (!interrupted.length) return;

      const leaseIds = interrupted.map(({ id }) => id);
      await tx.policyLease.updateMany({
        where: { id: { in: leaseIds }, leaseState: { not: 'UNRESOLVED' } },
        data: { leaseState: 'UNRESOLVED' },
      });
      await tx.policyOperation.updateMany({
        where: { policyLeaseId: { in: leaseIds }, resultState: 'PENDING' },
        data: {
          resultState: 'UNRESOLVED',
          verifiedState: 'UNRESOLVED',
          verifiedAt: null,
          completedAt: new Date(),
        },
      });
    });
  }

  /**
   * Serializes policy mutations on a scope with `SELECT ... FOR UPDATE` and
   * enforces an active `UserScopeGrant` for the exact `EnforcementScope`
   * (BR01, D06, D15).
   */
  async lockAndAuthorizeScope(
    tx: Prisma.TransactionClient,
    userId: string,
    scopeId: string,
    options: { allowInactiveForRecovery?: boolean } = {},
  ): Promise<LockedScopeRow> {
    const scope = await this.lockScope(tx, scopeId);

    const grant = await tx.userScopeGrant.findFirst({
      where: { userId, scopeId, revokedAt: null },
      select: { id: true },
    });
    if (!grant) {
      throw new ForbiddenException({
        code: 'SCOPE_ACCESS_DENIED',
        message: 'You do not have an active grant for this enforcement scope',
      });
    }

    if (!options.allowInactiveForRecovery && scope.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'SCOPE_INACTIVE',
        message: 'Enforcement scope is inactive',
      });
    }

    return scope;
  }

  async lockScope(
    tx: Prisma.TransactionClient,
    scopeId: string,
  ): Promise<LockedScopeRow> {
    const [scope] = await tx.$queryRaw<LockedScopeRow[]>`
      SELECT
        id,
        name,
        adapter_type AS "adapterType",
        network_selector AS "networkSelector",
        status
      FROM enforcement_scopes
      WHERE id = ${scopeId}::uuid
      FOR UPDATE
    `;
    if (!scope) {
      throw new NotFoundException({
        code: 'SCOPE_NOT_FOUND',
        message: 'Enforcement scope not found',
      });
    }

    return scope;
  }

  /**
   * Read-only authorization check for status queries (no row lock).
   */
  async authorizeScopeRead(
    userId: string,
    scopeId: string,
  ): Promise<LockedScopeRow> {
    const scope = await this.db.enforcementScope.findUnique({
      where: { id: scopeId },
      select: {
        id: true,
        name: true,
        adapterType: true,
        networkSelector: true,
        status: true,
      },
    });
    if (!scope) {
      throw new NotFoundException({
        code: 'SCOPE_NOT_FOUND',
        message: 'Enforcement scope not found',
      });
    }

    const grant = await this.db.userScopeGrant.findFirst({
      where: { userId, scopeId, revokedAt: null },
      select: { id: true },
    });
    if (!grant) {
      throw new ForbiddenException({
        code: 'SCOPE_ACCESS_DENIED',
        message: 'You do not have an active grant for this enforcement scope',
      });
    }

    return scope;
  }

  /**
   * Acquires an exclusive `PolicyLease` on the scope, saves the pre-class
   * `originalConfiguration` + planned `ownedChanges` BEFORE any AdGuard write,
   * and records the initial `APPLY` `PolicyOperation` + baseline audit event.
   */
  async acquireExclusiveLease(input: AcquireLeaseInput) {
    const validBaseline = validateObservedConfiguration(
      input.originalConfiguration,
    );
    const validOwned = validateOwnedChanges(input.ownedChanges);

    return this.db.$transaction(async (tx) => {
      await this.lockAndAuthorizeScope(tx, input.actorUserId, input.scopeId);

      const classroom = await tx.classroomSession.findUnique({
        where: { id: input.classroomSessionId },
        select: { scopeId: true, classroomState: true },
      });
      if (
        !classroom ||
        classroom.scopeId !== input.scopeId ||
        ['ENDING', 'ENDED'].includes(classroom.classroomState)
      ) {
        throw new ConflictException({
          code: 'CLASSROOM_ENDED',
          message:
            'Policy can only be acquired for a class on this scope that is not closing',
        });
      }

      // Check for an existing active lease on the scope (D06 exclusivity).
      const existingActive = await tx.policyLease.findFirst({
        where: {
          scopeId: input.scopeId,
          leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
        },
        include: {
          operations: {
            where: { operationId: input.operationId },
            take: 1,
          },
        },
      });

      if (existingActive) {
        // Idempotent replay check: if caller retried the exact same operationId
        // on the same classroom & lease, surface it instead of failing conflict.
        const matchingOp = existingActive.operations[0];
        if (
          matchingOp &&
          existingActive.classroomSessionId === input.classroomSessionId
        ) {
          if (matchingOp.action !== 'APPLY') {
            throw new ConflictException({
              code: 'OPERATION_ID_REUSED',
              message:
                'Operation ID was already used for a different policy action',
            });
          }
          return {
            lease: existingActive,
            operation: matchingOp,
            replayed: true,
          };
        }

        throw new ConflictException({
          code: 'SCOPE_LEASE_CONFLICT',
          message:
            'This enforcement scope already has an active or unresolved policy lease',
          activeLeaseId: existingActive.id,
          activeLeaseState: existingActive.leaseState,
        });
      }

      // The baseline was read before this lock. If another class's lease changed
      // since then, that class's rules may be in it, and saving it would treat
      // them as the network's own settings.
      const changedSinceRead = await tx.policyLease.findFirst({
        where: {
          scopeId: input.scopeId,
          updatedAt: { gte: input.baselineReadStartedAt },
        },
        select: { id: true },
      });
      if (changedSinceRead) {
        throw new ConflictException({
          code: 'SCOPE_CHANGED_DURING_APPLY',
          message:
            'Network settings changed while they were being read; try again',
        });
      }

      const lease = await tx.policyLease.create({
        data: {
          classroomSessionId: input.classroomSessionId,
          scopeId: input.scopeId,
          policyVersionId: input.policyVersionId,
          originalConfiguration:
            validBaseline as unknown as Prisma.InputJsonObject,
          ownedChanges: validOwned as unknown as Prisma.InputJsonObject,
          leaseState: 'APPLYING',
          expiresAt: input.expiresAt,
        },
      });

      const operation = await tx.policyOperation.create({
        data: {
          policyLeaseId: lease.id,
          operationId: input.operationId,
          action: 'APPLY',
          requestedState: input.requestedState,
          resultState: 'PENDING',
          retryCount: 0,
        },
      });

      await auditPolicyEvent(tx, {
        actorUserId: input.actorUserId,
        action: 'CAPTURE_BASELINE_SNAPSHOT',
        outcome: 'CONFIRMED',
        classroomSessionId: input.classroomSessionId,
        scopeId: input.scopeId,
        operationId: input.operationId,
      });

      return { lease, operation, replayed: false };
    });
  }

  /**
   * Persists `originalConfiguration` atomically ONLY while it is still NULL so
   * retries can never overwrite the pre-class baseline.
   */
  async persistBaselineOnce(
    leaseId: string,
    originalConfiguration: ObservedConfiguration,
  ): Promise<boolean> {
    const valid = validateObservedConfiguration(originalConfiguration);
    const { count } = await this.db.policyLease.updateMany({
      where: {
        id: leaseId,
        originalConfiguration: { equals: Prisma.DbNull },
      },
      data: {
        originalConfiguration: valid as unknown as Prisma.InputJsonObject,
      },
    });
    return count === 1;
  }

  /**
   * Updates only `applied` statuses on `PolicyLease.ownedChanges`, enforcing
   * that `kind` and `value` never change after initial persistence.
   */
  async updateOwnedChangesApplied(
    leaseId: string,
    nextOwnedChanges: OwnedChanges,
  ): Promise<OwnedChanges> {
    const validatedNext = validateOwnedChanges(nextOwnedChanges);
    const lease = await this.db.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
      select: { ownedChanges: true },
    });
    if (lease.ownedChanges !== null) {
      const existing = validateOwnedChanges(lease.ownedChanges);
      assertOwnedChangesIdentityUnchanged(existing, validatedNext);
    }
    await this.db.policyLease.update({
      where: { id: leaseId },
      data: {
        ownedChanges: validatedNext as unknown as Prisma.InputJsonObject,
      },
    });
    return validatedNext;
  }

  /**
   * Resets `applied` back to `null` for entries that are about to be retried
   * so a mid-flight crash cannot leave an applied rule marked `false`.
   */
  async resetOwnedChangesForRetry(
    leaseId: string,
    ownedChanges: OwnedChanges,
  ): Promise<OwnedChanges> {
    const reset: OwnedChanges = {
      schemaVersion: 1,
      changes: ownedChanges.changes.map((change) =>
        change.applied === true ? change : { ...change, applied: null },
      ),
    };
    return this.updateOwnedChangesApplied(leaseId, reset);
  }
}
