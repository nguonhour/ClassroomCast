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
  constructor(private readonly db: PrismaService) {}

  async run<T extends { lease: { leaseState: string } }>(
    operation: () => Promise<T>,
  ): Promise<T> {
    const owner = await this.acquire();
    const context = { owner, mutationStarted: false };
    return this.context.run(context, async () => {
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
