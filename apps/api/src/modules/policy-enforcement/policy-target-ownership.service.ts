import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/database/prisma.service';
import { ADGUARD_MVP_TARGET } from './policy-target';

/** Durable single-target ownership. No time-based takeover is permitted. */
@Injectable()
export class PolicyTargetOwnershipService {
  private readonly context = new AsyncLocalStorage<{
    owner: string;
    mutationStarted: boolean;
  }>();
  /**
   * Owner tokens this API process holds while an ordinary operation runs.
   * In memory only: it proves nothing about other processes, and is used
   * solely to refuse an operator takeover of a token this process still holds.
   */
  private readonly held = new Set<string>();
  constructor(private readonly db: PrismaService) {}

  async run<T extends { lease: { leaseState: string } }>(
    operation: () => Promise<T>,
  ): Promise<T> {
    const owner = await this.acquire();
    this.held.add(owner);
    const context = { owner, mutationStarted: false };
    try {
      return await this.context.run(context, async () => {
        try {
          const result = await operation();
          if (result.lease.leaseState === 'UNRESOLVED') {
            await this.markUnresolved(owner);
          } else {
            await this.release(owner);
          }
          return result;
        } catch (error) {
          if (context.mutationStarted) await this.markUnresolved(owner);
          else await this.release(owner);
          throw error;
        }
      });
    } finally {
      this.held.delete(owner);
    }
  }

  /** Whether this API process is still running the operation holding `owner`. */
  holds(owner: string): boolean {
    return this.held.has(owner);
  }

  /**
   * Operator takeover of an orphaned ACTIVE target, inside the caller's
   * transaction (which must hold the row lock and have created the recovery
   * attempt). The row is never released: it becomes UNRESOLVED under a new
   * token bound to the attempt, so the previous owner fails every owner check
   * (all require ACTIVE and its token). Returns the new token.
   */
  async takeOverOrphan(
    tx: Prisma.TransactionClient,
    observedOwner: string,
    recoveryAttemptId: string,
  ): Promise<string> {
    const next = randomUUID();
    const changed = await tx.$executeRaw`
      UPDATE policy_target_ownership
      SET state = 'UNRESOLVED', owner_token = ${next},
          recovery_attempt_id = ${recoveryAttemptId}::uuid, updated_at = NOW()
      WHERE target_key = ${ADGUARD_MVP_TARGET} AND owner_token = ${observedOwner}
        AND state = 'ACTIVE' AND recovery_attempt_id IS NULL
    `;
    if (changed !== 1) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
    return next;
  }

  async beforeMutation(): Promise<void> {
    const context = this.context.getStore();
    if (!context)
      throw new ConflictException({ code: 'ADGUARD_OWNER_REQUIRED' });
    await this.db.$transaction((tx) => this.assertOwner(tx, context.owner));
    context.mutationStarted = true;
  }

  async assertCurrentOwner(tx: Prisma.TransactionClient): Promise<void> {
    const context = this.context.getStore();
    if (!context)
      throw new ConflictException({ code: 'ADGUARD_OWNER_REQUIRED' });
    await this.assertOwner(tx, context.owner);
  }

  async updateOperation(args: Prisma.PolicyOperationUpdateArgs): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await this.assertCurrentOwner(tx);
      await tx.policyOperation.update(args);
    });
  }

  /** Claim an already quarantined target without ever making it available. */
  async lockRecoverableTarget(tx: Prisma.TransactionClient): Promise<void> {
    const rows = await tx.$queryRaw<
      { state: string; recoveryAttemptId: string | null }[]
    >`
      SELECT state, recovery_attempt_id AS "recoveryAttemptId"
      FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE
    `;
    if (
      rows.length !== 1 ||
      rows[0].state !== 'UNRESOLVED' ||
      rows[0].recoveryAttemptId !== null
    ) {
      throw new ConflictException({
        code: 'ADGUARD_RECOVERY_TARGET_UNAVAILABLE',
      });
    }
  }

  async acquireRecovery(
    tx: Prisma.TransactionClient,
    recoveryAttemptId: string,
  ): Promise<string> {
    const owner = randomUUID();
    const changed = await tx.$executeRaw`
      UPDATE policy_target_ownership
      SET owner_token = ${owner}, recovery_attempt_id = ${recoveryAttemptId}::uuid,
          updated_at = NOW()
      WHERE target_key = ${ADGUARD_MVP_TARGET} AND state = 'UNRESOLVED'
        AND recovery_attempt_id IS NULL
    `;
    if (changed !== 1) {
      throw new ConflictException({
        code: 'ADGUARD_RECOVERY_TARGET_UNAVAILABLE',
      });
    }
    return owner;
  }

  /** A recovery owner must match both its token and its durable attempt. */
  async assertRecoveryOwner(
    tx: Prisma.TransactionClient,
    owner: string,
    recoveryAttemptId: string,
  ): Promise<void> {
    const rows = await tx.$queryRaw<
      { ownerToken: string; recoveryAttemptId: string | null; state: string }[]
    >`
      SELECT owner_token AS "ownerToken", recovery_attempt_id AS "recoveryAttemptId", state
      FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE
    `;
    if (
      rows.length !== 1 ||
      rows[0].state !== 'UNRESOLVED' ||
      rows[0].ownerToken !== owner ||
      rows[0].recoveryAttemptId !== recoveryAttemptId
    ) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
  }

  /**
   * Release a recovery-held target inside the caller's finalization
   * transaction, so the target can only become available in the same commit
   * that restores the lease and completes the attempt. The caller must have
   * verified restoration; this checks only the durable owner.
   */
  async releaseRecovery(
    tx: Prisma.TransactionClient,
    owner: string,
    recoveryAttemptId: string,
  ): Promise<void> {
    await this.assertRecoveryOwner(tx, owner, recoveryAttemptId);
    const deleted = await tx.$executeRaw`
      DELETE FROM policy_target_ownership
      WHERE target_key = ${ADGUARD_MVP_TARGET} AND owner_token = ${owner}
        AND recovery_attempt_id = ${recoveryAttemptId}::uuid
        AND state = 'UNRESOLVED'
    `;
    if (deleted !== 1) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
  }

  /**
   * Supervised supersession of a blocked recovery attempt, inside the
   * caller's transaction. The target stays UNRESOLVED: the superseded attempt
   * is detached and the owner token rotated, which returns the row to the
   * same quarantined state an ambiguous ordinary operation leaves, from which
   * only a new attested recovery initiation can claim it. Returns the new
   * token so the caller can record its digest.
   */
  async supersedeRecovery(
    tx: Prisma.TransactionClient,
    owner: string,
    recoveryAttemptId: string,
  ): Promise<string> {
    await this.assertRecoveryOwner(tx, owner, recoveryAttemptId);
    const next = randomUUID();
    const changed = await tx.$executeRaw`
      UPDATE policy_target_ownership
      SET owner_token = ${next}, recovery_attempt_id = NULL, updated_at = NOW()
      WHERE target_key = ${ADGUARD_MVP_TARGET} AND owner_token = ${owner}
        AND recovery_attempt_id = ${recoveryAttemptId}::uuid
        AND state = 'UNRESOLVED'
    `;
    if (changed !== 1) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
    return next;
  }

  /** Recovery completion and release happen only in `releaseRecovery`, during finalization. */
  async transitionRecovery(
    owner: string,
    recoveryAttemptId: string,
    status:
      'INSPECTING' | 'AWAITING_OPERATOR_DECISIONS' | 'VERIFYING' | 'FAILED',
  ): Promise<void> {
    try {
      await this.db.$transaction(async (tx) => {
        await this.assertRecoveryOwner(tx, owner, recoveryAttemptId);
        const attempt = await tx.policyRecoveryAttempt.update({
          where: { id: recoveryAttemptId },
          data: {
            status,
            completedAt: status === 'FAILED' ? new Date() : null,
          },
        });
        await tx.auditEvent.create({
          data: {
            actorKind: 'SERVICE',
            actorReference: 'policy-recovery-service',
            scopeId: attempt.scopeId,
            recoveryAttemptId,
            action: 'RECOVERY_STATE_CHANGED',
            outcome: 'CONFIRMED',
            recoveryDetails: { schemaVersion: 1, status },
          },
        });
      });
    } catch (error) {
      if (error instanceof ConflictException) {
        const attempt = await this.db.policyRecoveryAttempt.findUnique({
          where: { id: recoveryAttemptId },
          select: { scopeId: true },
        });
        if (attempt)
          await this.db.auditEvent.create({
            data: {
              actorKind: 'SERVICE',
              actorReference: 'policy-recovery-service',
              scopeId: attempt.scopeId,
              recoveryAttemptId,
              action: 'RECOVERY_OWNER_REJECTED',
              outcome: 'FAILED',
            },
          });
      }
      throw error;
    }
  }

  async acquire(): Promise<string> {
    const owner = randomUUID();
    const created = await this.db.$executeRaw`
      INSERT INTO policy_target_ownership (target_key, owner_token, state)
      VALUES (${ADGUARD_MVP_TARGET}, ${owner}, 'ACTIVE')
      ON CONFLICT (target_key) DO NOTHING
    `;
    if (created !== 1) {
      throw new ConflictException({
        code: 'ADGUARD_TARGET_BUSY',
        message: 'The AdGuard target is owned or requires recovery',
      });
    }
    return owner;
  }

  /** Lock and verify ownership inside the same transaction as final updates. */
  async assertOwner(
    tx: Prisma.TransactionClient,
    owner: string,
  ): Promise<void> {
    const rows = await tx.$queryRaw<{ ownerToken: string; state: string }[]>`
      SELECT owner_token AS "ownerToken", state FROM policy_target_ownership
      WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE
    `;
    if (
      rows.length !== 1 ||
      rows[0].ownerToken !== owner ||
      rows[0].state !== 'ACTIVE'
    ) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
  }

  async release(owner: string): Promise<void> {
    const deleted = await this.db.$executeRaw`
      DELETE FROM policy_target_ownership
      WHERE target_key = ${ADGUARD_MVP_TARGET} AND owner_token = ${owner}
        AND state = 'ACTIVE'
    `;
    if (deleted !== 1) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
  }

  async markUnresolved(owner: string): Promise<void> {
    const changed = await this.db.$executeRaw`
      UPDATE policy_target_ownership SET state = 'UNRESOLVED', updated_at = NOW()
      WHERE target_key = ${ADGUARD_MVP_TARGET} AND owner_token = ${owner}
        AND state = 'ACTIVE'
    `;
    if (changed !== 1) {
      throw new ConflictException({ code: 'ADGUARD_TARGET_OWNER_LOST' });
    }
  }
}
