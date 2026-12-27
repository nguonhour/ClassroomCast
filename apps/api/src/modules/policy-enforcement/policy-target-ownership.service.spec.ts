import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../common/database/prisma.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';

describe('PolicyTargetOwnershipService', () => {
  it('quarantines an interrupted write without releasing ownership', async () => {
    const db = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(async (fn: (tx: object) => Promise<void>) =>
        fn({}),
      ),
    };
    const service = new PolicyTargetOwnershipService(
      db as unknown as PrismaService,
    );
    jest.spyOn(service, 'assertOwner').mockResolvedValue();
    const release = jest.spyOn(service, 'release');
    const quarantine = jest.spyOn(service, 'markUnresolved');
    await expect(
      service.run(async () => {
        await service.beforeMutation();
        throw new Error('write response lost');
      }),
    ).rejects.toThrow('write response lost');
    expect(quarantine).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
  });

  it('refuses acquisition when the target is already owned', async () => {
    const db = { $executeRaw: jest.fn().mockResolvedValue(0) };
    const service = new PolicyTargetOwnershipService(
      db as unknown as PrismaService,
    );
    await expect(service.acquire()).rejects.toThrow(ConflictException);
  });

  it('rejects a stale owner attempting release or quarantine', async () => {
    const db = { $executeRaw: jest.fn().mockResolvedValue(0) };
    const service = new PolicyTargetOwnershipService(
      db as unknown as PrismaService,
    );
    await expect(service.release('old-owner')).rejects.toThrow(
      ConflictException,
    );
    await expect(service.markUnresolved('old-owner')).rejects.toThrow(
      ConflictException,
    );
  });

  it('rejects finalization when a different owner holds the target', async () => {
    const db = {} as PrismaService;
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ ownerToken: 'new-owner', state: 'ACTIVE' }]),
    } as unknown as Prisma.TransactionClient;
    const service = new PolicyTargetOwnershipService(db);
    await expect(service.assertOwner(tx, 'old-owner')).rejects.toThrow(
      ConflictException,
    );
    await expect(service.assertOwner(tx, 'new-owner')).resolves.toBeUndefined();
  });
});
