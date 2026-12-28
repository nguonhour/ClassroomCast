import { PolicyRecoveryDecisionService } from './policy-recovery-decision.service';
import type { PrismaService } from '../../common/database/prisma.service';
import type { PolicyLeaseService } from './policy-lease.service';
import type { PolicyTargetOwnershipService } from './policy-target-ownership.service';

describe('PolicyRecoveryDecisionService input validation', () => {
  const db = {} as PrismaService;
  const authorizeScopeRead = jest.fn();
  const leases = { authorizeScopeRead } as unknown as PolicyLeaseService;
  const ownership = {} as PolicyTargetOwnershipService;
  const service = new PolicyRecoveryDecisionService(db, leases, ownership);
  it('rejects a non-NET actor before authorizing the scope', async () => {
    await expect(
      service.record(
        { id: 'user', roles: ['TCH'] },
        'scope',
        'attempt',
        'finding',
        { inspectionRevision: 1, decision: 'KEEP', reason: 'reviewed' },
      ),
    ).rejects.toMatchObject({ response: { code: 'ACCESS_DENIED' } });
    expect(authorizeScopeRead).not.toHaveBeenCalled();
  });
  it.each(['', ' ', 'invalid\nreason', 'x'.repeat(1001)])(
    'rejects invalid reason before authorizing the scope',
    async (reason) => {
      await expect(
        service.record(
          { id: 'user', roles: ['NET'] },
          'scope',
          'attempt',
          'finding',
          { inspectionRevision: 1, decision: 'KEEP', reason },
        ),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_RECOVERY_DECISION' },
      });
      expect(authorizeScopeRead).not.toHaveBeenCalled();
    },
  );
  it('rejects an invalid revision before authorizing the scope', async () => {
    await expect(
      service.record(
        { id: 'user', roles: ['NET'] },
        'scope',
        'attempt',
        'finding',
        { inspectionRevision: 0, decision: 'KEEP', reason: 'reviewed' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_RECOVERY_DECISION' },
    });
  });
});
