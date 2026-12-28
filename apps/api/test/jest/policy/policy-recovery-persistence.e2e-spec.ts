import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';

describe('Policy recovery persistence', () => {
  let schema: IsolatedPolicySchema;
  let db: PrismaClient;
  let userId: string;
  let scopeId: string;

  beforeAll(async () => {
    schema = new IsolatedPolicySchema();
    await schema.create();
    db = new PrismaClient();
    const user = await db.user.create({
      data: {
        username: `recovery-${randomUUID()}`,
        fullName: 'Recovery operator',
        accountStatus: 'ACTIVE',
      },
    });
    const scope = await db.enforcementScope.create({
      data: {
        name: 'Recovery scope',
        adapterType: 'ADGUARD_HOME',
        networkSelector: 'test',
        status: 'ACTIVE',
      },
    });
    userId = user.id;
    scopeId = scope.id;
  }, 30000);

  afterAll(async () => {
    await db?.$disconnect();
    await schema?.dispose();
  });

  function attempt(targetKey = randomUUID()) {
    return db.policyRecoveryAttempt.create({
      data: {
        targetKey,
        scopeId,
        initiatedByUserId: userId,
        status: 'INSPECTING',
        workersStoppedAttestedAt: new Date(),
        adguardRestartAttestedAt: new Date(),
      },
    });
  }

  it('supports a null legacy lease and related findings and audit decisions', async () => {
    const recovery = await attempt();
    expect(recovery.policyLeaseId).toBeNull();
    const findings = await Promise.all(
      ['a', 'b'].map((value) =>
        db.policyRecoveryFinding.create({
          data: {
            recoveryAttemptId: recovery.id,
            inspectionRevision: 1,
            kind: 'USER_RULE',
            value,
            baselineCount: 0,
            observedCount: 1,
            snapshotApplied: false,
            observedAt: new Date(),
            resolutionState: 'PENDING',
          },
        }),
      ),
    );
    for (const decision of ['KEEP', 'REMOVE', 'UNABLE_TO_DETERMINE']) {
      await db.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: userId,
          scopeId,
          action: 'RECOVERY_FINDING_DECISION',
          outcome: 'CONFIRMED',
          recoveryAttemptId: recovery.id,
          recoveryDetails: {
            schemaVersion: 1,
            findingId: findings[0].id,
            inspectionRevision: 1,
            decision,
            reason: 'Operator reviewed the entry',
          },
        },
      });
    }
    const loaded = await db.policyRecoveryAttempt.findUniqueOrThrow({
      where: { id: recovery.id },
      include: {
        findings: true,
        auditEvents: true,
        initiatedBy: true,
        scope: true,
      },
    });
    expect(loaded.findings).toHaveLength(2);
    expect(loaded.auditEvents).toHaveLength(3);
    expect(loaded.initiatedBy.id).toBe(userId);
    expect(loaded.scope.id).toBe(scopeId);
    await expect(
      db.auditEvent.delete({ where: { id: loaded.auditEvents[0].id } }),
    ).rejects.toThrow();
    await expect(
      db.auditEvent.update({
        where: { id: loaded.auditEvents[0].id },
        data: { outcome: 'FAILED' },
      }),
    ).rejects.toThrow();
    await expect(
      db.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: userId,
          scopeId,
          action: 'RECOVERY_FINDING_DECISION',
          outcome: 'CONFIRMED',
          recoveryAttemptId: recovery.id,
          recoveryDetails: {
            schemaVersion: 1,
            findingId: findings[0].id,
            inspectionRevision: 2,
            decision: 'KEEP',
            reason: 'Incorrect inspection revision',
          },
        },
      }),
    ).rejects.toThrow();
  });

  it('rejects invalid status and enforces a single nonterminal attempt per target', async () => {
    const target = randomUUID();
    const first = await attempt(target);
    await expect(attempt(target)).rejects.toThrow();
    await expect(
      db.policyRecoveryAttempt.update({
        where: { id: first.id },
        data: { status: 'WRONG' },
      }),
    ).rejects.toThrow();
    for (const status of [
      'AWAITING_OPERATOR_DECISIONS',
      'VERIFYING',
      'INSPECTING',
    ]) {
      await expect(
        db.policyRecoveryAttempt.update({
          where: { id: first.id },
          data: { status },
        }),
      ).resolves.toBeDefined();
    }
    await db.policyRecoveryAttempt.update({
      where: { id: first.id },
      data: { status: 'FAILED', completedAt: new Date() },
    });
    await expect(attempt(target)).resolves.toBeDefined();
    await expect(
      db.policyRecoveryAttempt.update({
        where: { id: first.id },
        data: { status: 'INSPECTING', completedAt: null },
      }),
    ).rejects.toThrow();
  });

  it('rejects one of two independent clients racing for the same target', async () => {
    const other = new PrismaClient();
    const targetKey = randomUUID();
    const data = {
      targetKey,
      scopeId,
      initiatedByUserId: userId,
      status: 'INSPECTING',
      workersStoppedAttestedAt: new Date(),
      adguardRestartAttestedAt: new Date(),
    };
    try {
      const results = await Promise.allSettled([
        db.policyRecoveryAttempt.create({ data }),
        other.policyRecoveryAttempt.create({ data }),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1);
    } finally {
      await other.$disconnect();
    }
  });

  it('requires ownership to be unresolved and match the recovery target', async () => {
    const recovery = await attempt();
    await expect(
      db.policyTargetOwnership.create({
        data: {
          targetKey: recovery.targetKey,
          ownerToken: randomUUID(),
          state: 'ACTIVE',
          recoveryAttemptId: recovery.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.policyTargetOwnership.create({
        data: {
          targetKey: randomUUID(),
          ownerToken: randomUUID(),
          state: 'UNRESOLVED',
          recoveryAttemptId: recovery.id,
        },
      }),
    ).rejects.toThrow();
    await db.policyTargetOwnership.create({
      data: {
        targetKey: recovery.targetKey,
        ownerToken: randomUUID(),
        state: 'UNRESOLVED',
        recoveryAttemptId: recovery.id,
      },
    });
    expect(
      (
        await db.policyRecoveryAttempt.findUniqueOrThrow({
          where: { id: recovery.id },
          include: { ownership: true },
        })
      ).ownership?.state,
    ).toBe('UNRESOLVED');
  });

  it('rejects malformed decision details and unversioned summaries', async () => {
    const recovery = await attempt();
    await expect(
      db.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: userId,
          scopeId,
          action: 'RECOVERY_FINDING_DECISION',
          outcome: 'CONFIRMED',
          recoveryAttemptId: recovery.id,
          recoveryDetails: { schemaVersion: 1, decision: 'DELETE_ALL' },
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.policyRecoveryAttempt.update({
        where: { id: recovery.id },
        data: { verificationSummary: { status: 'OK' } },
      }),
    ).rejects.toThrow();
    await expect(
      db.policyRecoveryAttempt.update({
        where: { id: recovery.id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      }),
    ).rejects.toThrow();
  });
});
