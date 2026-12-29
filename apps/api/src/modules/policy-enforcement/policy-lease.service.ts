import { randomUUID } from 'node:crypto';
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
import { ADGUARD_MVP_TARGET } from './policy-target';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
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
  requestFingerprint: string;
  requestedState: string;
  originalConfiguration: ObservedConfiguration;
  /** Taken just before `originalConfiguration` was read. */
  baselineReadStartedAt: Date;
  ownedChanges: OwnedChanges;
  expiresAt: Date;
  /**
   * D04 teacher Start (S6 option A): the actor's TCH role is re-checked under
   * lock, and the actor must own the classroom, which must be CREATED and
   * never opened. Absent for the SYS/NET manual APPLY, which is unchanged.
   */
  teacherStart?: boolean;
}

@Injectable()
export class PolicyLeaseService implements OnApplicationBootstrap {
  constructor(
    private readonly db: PrismaService,
    private readonly ownership: PolicyTargetOwnershipService,
  ) {}

  /**
   * T16.92: after a restart, mark leases whose work was interrupted, or whose
   * class closed without restoration, as UNRESOLVED so the need for recovery
   * stays visible. Nothing is released.
   *
   * It defers to durable target ownership. Every APPLY, RESTORE and
   * RECONCILE holds the ownership row from before its lease changes until
   * final persistence, so a row means an operation may still be running (in
   * this or another API process) or that recovery owns the target. Then
   * nothing changes here: operator takeover and recovery, with their
   * attestations and audit, decide. The row is taken for the length of this
   * transaction, as `acquire()` does, so no operation can start meanwhile.
   *
   * When leases were marked UNRESOLVED the row is kept as an UNRESOLVED
   * target, as `markUnresolved` does after a failed operation: operator
   * recovery starts only from a quarantined target, and new operations stay
   * refused. Otherwise the row is removed and the target stays available.
   */
  async onApplicationBootstrap(): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const claimed = await tx.$executeRaw`
        INSERT INTO policy_target_ownership (target_key, owner_token, state)
        VALUES (${ADGUARD_MVP_TARGET}, ${`bootstrap-${randomUUID()}`}, 'ACTIVE')
        ON CONFLICT (target_key) DO NOTHING
      `;
      if (claimed !== 1) return;
      if (await this.relabelInterrupted(tx)) {
        await tx.$executeRaw`
          UPDATE policy_target_ownership
          SET state = 'UNRESOLVED', owner_token = ${randomUUID()}, updated_at = NOW()
          WHERE target_key = ${ADGUARD_MVP_TARGET}
        `;
      } else {
        await tx.$executeRaw`
          DELETE FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET}
        `;
      }
    });
  }

  /** Returns whether any lease was left UNRESOLVED. */
  private async relabelInterrupted(
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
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
    if (!interrupted.length) return false;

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
    return true;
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
    options: {
      allowInactiveForRecovery?: boolean;
      /**
       * Recheck this staff role in the caller's transaction, with the same
       * predicate as session authentication (active account, unrevoked
       * assignment, active role). The assignment row is share-locked, so a
       * revocation cannot commit between this check and the caller's commit.
       */
      requireRole?: 'NET' | 'TCH';
    } = {},
  ): Promise<LockedScopeRow> {
    if (options.requireRole) {
      const [role] = await tx.$queryRaw<{ id: string }[]>`
        SELECT ur.id
        FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        JOIN users u ON u.id = ur.user_id
        WHERE ur.user_id = ${userId}::uuid
          AND ur.revoked_at IS NULL
          AND r.code = ${options.requireRole}
          AND r.status = 'ACTIVE'
          AND u.account_status = 'ACTIVE'
        LIMIT 1
        FOR SHARE OF ur
      `;
      if (!role) throw new ForbiddenException({ code: 'ACCESS_DENIED' });
    }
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
      await this.ownership.assertCurrentOwner(tx);
      await this.lockAndAuthorizeScope(
        tx,
        input.actorUserId,
        input.scopeId,
        input.teacherStart ? { requireRole: 'TCH' } : {},
      );

      if (input.teacherStart) {
        // Same lock order as the opening gate: scope, classroom, target. The
        // share lock holds the class unchanged (not cancelled, not opened)
        // until the lease is committed.
        const [owned] = await tx.$queryRaw<
          { state: string; opened: Date | null }[]
        >`
          SELECT classroom_state AS state, opened_at AS opened
          FROM classroom_sessions
          WHERE id = ${input.classroomSessionId}::uuid
            AND teacher_id = ${input.actorUserId}::uuid
            AND scope_id = ${input.scopeId}::uuid
          FOR SHARE
        `;
        if (!owned || owned.state !== 'CREATED' || owned.opened) {
          throw new ConflictException({
            code: 'CLASSROOM_NOT_STARTABLE',
            message: 'Only an unstarted classroom you own can be started',
          });
        }
      }

      // Distinct scope rows still share the same global AdGuard configuration.
      // A transaction-scoped advisory lock coordinates lease acquisition across
      // API processes without exposing the configured URL or credentials.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtext(${ADGUARD_MVP_TARGET}))::text
      `;

      const classroom = await tx.classroomSession.findUnique({
        where: { id: input.classroomSessionId },
        select: { scopeId: true, classroomState: true, policyProfileId: true },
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

      // Every policy lease in this MVP uses the single configured target.
      const existingActive = await tx.policyLease.findFirst({
        where: {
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
          existingActive.leaseState !== 'UNRESOLVED' &&
          matchingOp &&
          existingActive.scopeId === input.scopeId &&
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
            'The AdGuard target already has an active or unresolved policy lease',
          activeLeaseId: existingActive.id,
          activeLeaseState: existingActive.leaseState,
        });
      }

      // The profile is re-read under the scope lock, which profile edits also
      // take: a profile changed since APPLY read it is refused before any
      // AdGuard write.
      const version = await tx.policyVersion.findUnique({
        where: { id: input.policyVersionId },
        select: { profileId: true },
      });
      if (!version || version.profileId !== classroom.policyProfileId) {
        throw new ConflictException({
          code: 'POLICY_PROFILE_CHANGED',
          message: "The classroom's restriction profile changed; try again",
        });
      }

      // TODO(D06/D07): every classroom shares one AdGuard target, so a policy
      // would also restrict any other class in progress. Interim rule: refuse
      // while another class is OPEN or ENDING. Classes open only under this
      // advisory lock (start), so none can open between this check and commit;
      // once the lease commits, start refuses until it is restored.
      const otherInProgress = await tx.classroomSession.findFirst({
        where: {
          id: { not: input.classroomSessionId },
          classroomState: { in: ['OPEN', 'ENDING'] },
        },
        select: { id: true },
      });
      if (otherInProgress) {
        throw new ConflictException({
          code: 'OTHER_CLASSROOM_OPEN',
          message:
            'Another classroom is open or ending; restrictions would apply to it too',
        });
      }

      // The baseline was read before this lock. If another class's lease changed
      // since then, that class's rules may be in it, and saving it would treat
      // them as the network's own settings.
      const changedSinceRead = await tx.policyLease.findFirst({
        where: {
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
          requestFingerprint: input.requestFingerprint,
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
    await this.db.$transaction(async (tx) => {
      await this.ownership.assertCurrentOwner(tx);
      const lease = await tx.policyLease.findUniqueOrThrow({
        where: { id: leaseId },
        select: { ownedChanges: true },
      });
      if (lease.ownedChanges !== null) {
        const existing = validateOwnedChanges(lease.ownedChanges);
        assertOwnedChangesIdentityUnchanged(existing, validatedNext);
      }
      await tx.policyLease.update({
        where: { id: leaseId },
        data: {
          ownedChanges: validatedNext as unknown as Prisma.InputJsonObject,
        },
      });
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
