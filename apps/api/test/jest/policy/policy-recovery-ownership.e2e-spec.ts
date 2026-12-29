import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../../src/common/database/prisma.service';
import { PolicyLeaseService } from '../../../src/modules/policy-enforcement/policy-lease.service';
import { PolicyTargetOwnershipService } from '../../../src/modules/policy-enforcement/policy-target-ownership.service';
import { PolicyRecoveryService } from '../../../src/modules/policy-enforcement/policy-recovery.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { assignNetRole } from '../../fixtures/staff-role';
import { AdGuardHealthService } from '../../../src/adapters/adguard/adguard-health.service';
import { AdGuardPolicyAdapter } from '../../../src/adapters/adguard/adguard-policy.adapter';
import { PolicyRecoveryInspectionService } from '../../../src/modules/policy-enforcement/policy-recovery-inspection.service';
import { PolicyRecoveryDecisionService } from '../../../src/modules/policy-enforcement/policy-recovery-decision.service';
import { PolicyRecoveryPreflightService } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';

const confirmed = {
  previousWorkersStopped: true,
  adguardStoppedAndRestarted: true,
};
describe('Recovery authorization and durable ownership (PostgreSQL)', () => {
  let schema: IsolatedPolicySchema;
  let db: PrismaClient;
  let recovery: PolicyRecoveryService;
  let ownership: PolicyTargetOwnershipService;
  let userId: string;
  let scopeId: string;
  let leaseId: string;
  const actor = () => ({ id: userId, roles: ['NET' as const] });

  beforeEach(async () => {
    schema = new IsolatedPolicySchema();
    await schema.create();
    db = new PrismaClient();
    ownership = new PolicyTargetOwnershipService(
      db as unknown as PrismaService,
    );
    recovery = new PolicyRecoveryService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
    );
    const user = await db.user.create({
      data: {
        username: `recovery-${randomUUID()}`,
        fullName: 'Operator',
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
    await assignNetRole(db, userId);
    scopeId = scope.id;
    await db.userScopeGrant.create({
      data: { userId, scopeId, grantedBy: userId },
    });
    const profile = await db.policyProfile.create({
      data: {
        name: 'Recovery',
        status: 'ACTIVE',
        versions: {
          create: {
            versionNumber: 1,
            content: {
              defaultMode: 'ALLOW_ALL',
              allowedDomains: [],
              blockedDomains: ['example.test', 'second.test'],
              blockedServices: ['example-service'],
            },
          },
        },
      },
      include: { versions: true },
    });
    const classroom = await db.classroomSession.create({
      data: {
        teacherId: userId,
        scopeId,
        title: 'Recovery test',
        capacity: 10,
        joinCodeHash: randomUUID(),
        joinCodeExpiresAt: new Date(Date.now() + 3600000),
        // Recovery refuses an OPEN class (D04); the class has ended and its
        // restore is unresolved.
        classroomState: 'ENDING',
        admissionMode: 'AUTO',
      },
    });
    const lease = await db.policyLease.create({
      data: {
        classroomSessionId: classroom.id,
        scopeId,
        policyVersionId: profile.versions[0].id,
        leaseState: 'UNRESOLVED',
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    leaseId = lease.id;
    await db.policyTargetOwnership.create({
      data: {
        targetKey: ADGUARD_MVP_TARGET,
        ownerToken: 'prior-owner',
        state: 'UNRESOLVED',
      },
    });
  }, 30000);
  afterEach(async () => {
    await db?.$disconnect();
    await schema?.dispose();
  });

  async function inspectionFixture() {
    const fake = new FakeAdGuardServer();
    const client = fake.asClient();
    const verifyAuthentication = jest.fn().mockResolvedValue(undefined);
    client.verifyManagementAuthentication = verifyAuthentication;
    const baseline = await new AdGuardPolicyAdapter(client).readBaseline(
      'test',
    );
    // The production writer validates the snapshot and writes it only once.
    expect(
      await new PolicyLeaseService(
        db as unknown as PrismaService,
        ownership,
      ).persistBaselineOnce(leaseId, baseline),
    ).toBe(true);
    await db.policyLease.update({
      where: { id: leaseId },
      data: {
        ownedChanges: {
          schemaVersion: 1,
          changes: [
            { kind: 'USER_RULE', value: '||example.test^', applied: false },
            { kind: 'USER_RULE', value: '||second.test^', applied: null },
            {
              kind: 'BLOCKED_SERVICE',
              value: 'example-service',
              applied: true,
            },
          ],
        },
      },
    });
    await db.policyOperation.create({
      data: {
        policyLeaseId: leaseId,
        operationId: randomUUID(),
        action: 'APPLY',
        requestedState: 'APPLY',
        resultState: 'UNRESOLVED',
      },
    });
    const attempt = await recovery.initiate(actor(), scopeId, confirmed);
    const inspector = new PolicyRecoveryInspectionService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    return { fake, client, attempt, inspector, verifyAuthentication };
  }

  function decisionService(client: PrismaClient = db) {
    const currentOwnership = new PolicyTargetOwnershipService(
      client as unknown as PrismaService,
    );
    return new PolicyRecoveryDecisionService(
      client as unknown as PrismaService,
      new PolicyLeaseService(
        client as unknown as PrismaService,
        currentOwnership,
      ),
      currentOwnership,
    );
  }

  it('creates an auditable preflight preserving baseline and administrator entries', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^', '||second.test^', '||admin.test^');
    const result = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    for (const finding of result.findings)
      await decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        finding.id,
        {
          inspectionRevision: 1,
          decision: finding.value === '||example.test^' ? 'KEEP' : 'REMOVE',
          reason: 'Reviewed by operator',
        },
      );
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    const plan = await preflight.preflight(
      actor(),
      scopeId,
      attempt.attemptId,
      1,
    );
    expect(plan.expectedConfiguration.userRules).toContain('||example.test^');
    expect(plan.expectedConfiguration.userRules).toContain('||admin.test^');
    expect(plan.expectedConfiguration.userRules).not.toContain(
      '||second.test^',
    );
    expect(plan.decisionReferences).toHaveLength(2);
    expect(
      await db.policyRecoveryExecutionPlan.count({
        where: { recoveryAttemptId: attempt.attemptId },
      }),
    ).toBe(1);
    await expect(
      db.policyRecoveryExecutionPlan.delete({ where: { id: plan.id } }),
    ).rejects.toThrow();
    expect(
      await db.auditEvent.count({
        where: {
          recoveryAttemptId: attempt.attemptId,
          action: 'RECOVERY_PREFLIGHT_COMPLETED',
        },
      }),
    ).toBe(1);
    expect(fake.setRulesCalls).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('blocks missing and unresolved decisions, changed configuration, and stale revisions', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const result = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_DECISION_REQUIRED' },
    });
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      result.findings[0].id,
      {
        inspectionRevision: 1,
        decision: 'UNABLE_TO_DETERMINE',
        reason: 'Insufficient evidence',
      },
    );
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_DECISION_UNRESOLVED' },
    });
    await inspector.inspect(actor(), scopeId, attempt.attemptId);
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    const findings = await db.policyRecoveryFinding.findMany({
      where: { recoveryAttemptId: attempt.attemptId, inspectionRevision: 2 },
    });
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      findings[0].id,
      { inspectionRevision: 2, decision: 'KEEP', reason: 'Reviewed' },
    );
    fake.userRules.push('||changed-admin.test^');
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 2),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
  });

  it('rejects preflight if another inspection completes during external reads', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
    );
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    let started!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.duringNextRulesRead = async () => {
      started();
      await paused;
    };
    const pending = preflight.preflight(actor(), scopeId, attempt.attemptId, 1);
    await ready;
    await inspector.inspect(actor(), scopeId, attempt.attemptId);
    release();
    await expect(pending).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
  });

  it('rejects a stale recovery token and leaves quarantine intact', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
    );
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    let started!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.duringNextRulesRead = async () => {
      started();
      await paused;
    };
    const pending = preflight.preflight(actor(), scopeId, attempt.attemptId, 1);
    await ready;
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: randomUUID() },
    });
    release();
    await expect(pending).rejects.toMatchObject({
      response: { code: 'RECOVERY_PREFLIGHT_STALE' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('does not let concurrent duplicate decisions alter a preflight plan', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    const input = {
      inspectionRevision: 1,
      decision: 'KEEP' as const,
      reason: 'Reviewed',
    };
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      input,
    );
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    let started!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.duringNextRulesRead = async () => {
      started();
      await paused;
    };
    const pending = preflight.preflight(actor(), scopeId, attempt.attemptId, 1);
    await ready;
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        inspection.findings[0].id,
        input,
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_DECISION_ALREADY_RECORDED' },
    });
    release();
    expect((await pending).retained).toHaveLength(1);
  });

  it('leaves quarantine intact when preflight external reads fail', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
    );
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    fake.unreachable = true;
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PREFLIGHT_READ_FAILED' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('rejects invalid saved operation evidence and unauthorized operators', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
    );
    const preflight = new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    await expect(
      preflight.preflight(
        { id: userId, roles: ['TCH'] },
        scopeId,
        attempt.attemptId,
        1,
      ),
    ).rejects.toThrow();
    await db.policyOperation.updateMany({
      where: { policyLeaseId: leaseId },
      data: { action: 'RESTORE' },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_OPERATION_EVIDENCE_MISSING' },
    });
    await db.policyOperation.updateMany({
      where: { policyLeaseId: leaseId },
      data: { action: 'APPLY' },
    });
    await db.policyLease.update({
      where: { id: leaseId },
      data: { originalConfiguration: { invalid: true } },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_BASELINE_REVIEW_REQUIRED' },
    });
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toThrow();
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
  });

  it('rolls back plan persistence when the final transaction is interrupted', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
    );
    let transactionCount = 0;
    const wrapper = {
      $transaction: (
        callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        db.$transaction(async (tx) => {
          transactionCount += 1;
          if (transactionCount === 1) return callback(tx);
          const intercepted = new Proxy(tx, {
            get(target, property) {
              if (property !== 'policyRecoveryExecutionPlan')
                return Reflect.get(target, property) as unknown;
              return new Proxy(target.policyRecoveryExecutionPlan, {
                get(delegate, key) {
                  if (key !== 'create')
                    return Reflect.get(delegate, key) as unknown;
                  return async (
                    args: Prisma.PolicyRecoveryExecutionPlanCreateArgs,
                  ) => {
                    await delegate.create(args);
                    throw new Error('simulated interruption');
                  };
                },
              });
            },
          });
          return callback(intercepted);
        }),
    } as unknown as PrismaService;
    const preflight = new PolicyRecoveryPreflightService(
      wrapper,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toThrow('simulated interruption');
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
    expect(
      await db.auditEvent.count({
        where: {
          recoveryAttemptId: attempt.attemptId,
          action: 'RECOVERY_PREFLIGHT_COMPLETED',
        },
      }),
    ).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  function preflightService(client: ReturnType<FakeAdGuardServer['asClient']>) {
    return new PolicyRecoveryPreflightService(
      db as unknown as PrismaService,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
    );
  }

  async function decidedFixture(decision: 'KEEP' | 'REMOVE' = 'KEEP') {
    const fixture = await inspectionFixture();
    fixture.fake.userRules.push('||example.test^');
    const inspection = await fixture.inspector.inspect(
      actor(),
      scopeId,
      fixture.attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      fixture.attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision, reason: 'Reviewed' },
    );
    return { ...fixture, preflight: preflightService(fixture.client) };
  }

  async function rejectionCodes(attemptId: string) {
    const events = await db.auditEvent.findMany({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_PREFLIGHT_REJECTED',
      },
      orderBy: { occurredAt: 'asc' },
    });
    return events.map(
      (event) => (event.recoveryDetails as { code: string }).code,
    );
  }

  function pauseNextRulesRead(fake: FakeAdGuardServer) {
    let started!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.duringNextRulesRead = async () => {
      started();
      await paused;
    };
    return { ready, release };
  }

  it('binds the plan to the revision and lists untouched baseline and administrator entries', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^', '||second.test^', '||admin.test^');
    const writes = jest.fn();
    client.setFilteringRules = writes;
    client.updateBlockedServices = writes;
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    for (const finding of inspection.findings)
      await decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        finding.id,
        {
          inspectionRevision: 1,
          decision: finding.value === '||example.test^' ? 'KEEP' : 'REMOVE',
          reason: 'Reviewed',
        },
      );
    const plan = await preflightService(client).preflight(
      actor(),
      scopeId,
      attempt.attemptId,
      1,
    );
    expect(plan).toMatchObject({
      schemaVersion: 1,
      attemptId: attempt.attemptId,
      targetKey: ADGUARD_MVP_TARGET,
      scopeId,
      policyLeaseId: leaseId,
      inspectionRevision: 1,
    });
    expect(plan.untouched.baseline.map((e) => e.value)).toEqual(
      expect.arrayContaining([
        '@@||school.local^',
        '||preexisting-malware.test^',
      ]),
    );
    expect(plan.untouched.unrelated).toEqual([
      { kind: 'USER_RULE', value: '||admin.test^', count: 1 },
    ]);
    expect(plan.retained.map((e) => e.value)).toEqual(['||example.test^']);
    expect(plan.removals.map((e) => e.value)).toEqual(['||second.test^']);
    expect(plan.validations.every((v) => v.result === 'PASSED')).toBe(true);
    const stored = await db.policyRecoveryExecutionPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(stored.inspectionRevision).toBe(1);
    expect(stored.plan).toEqual(JSON.parse(JSON.stringify(plan)));
    const audit = await db.auditEvent.findFirstOrThrow({
      where: {
        recoveryAttemptId: attempt.attemptId,
        action: 'RECOVERY_PREFLIGHT_COMPLETED',
      },
    });
    // The audit record carries digests and counts, never rule values.
    expect(JSON.stringify(audit.recoveryDetails)).not.toContain('test^');
    expect(audit.recoveryDetails).toMatchObject({
      planId: plan.id,
      expectedDigest: plan.expectedDigest,
      retainedCount: 1,
      removalCount: 1,
    });
    expect(writes).not.toHaveBeenCalled();
    expect(
      (
        await db.policyRecoveryAttempt.findUniqueOrThrow({
          where: { id: attempt.attemptId },
        })
      ).status,
    ).toBe('AWAITING_OPERATOR_DECISIONS');
  });

  it('lets only one of two concurrent preflights persist a plan', async () => {
    const { fake, attempt, preflight } = await decidedFixture();
    const gate = pauseNextRulesRead(fake);
    const first = preflight.preflight(actor(), scopeId, attempt.attemptId, 1);
    await gate.ready;
    await preflight.preflight(actor(), scopeId, attempt.attemptId, 1);
    gate.release();
    await expect(first).rejects.toMatchObject({
      response: { code: 'RECOVERY_PREFLIGHT_STALE' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(1);
    expect(await rejectionCodes(attempt.attemptId)).toEqual([
      'RECOVERY_PREFLIGHT_STALE',
    ]);
  });

  it('rejects a configuration change between the two live reads', async () => {
    const { fake, attempt, preflight } = await decidedFixture();
    fake.duringNextRulesRead = () => {
      fake.userRules.push('||late-admin-edit.test^');
      return Promise.resolve();
    };
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
    expect(await rejectionCodes(attempt.attemptId)).toEqual([
      'RECOVERY_INSPECTION_STALE',
    ]);
  });

  it('rejects conflicting operation evidence', async () => {
    const { attempt, preflight } = await decidedFixture();
    const extra = await db.policyOperation.create({
      data: {
        policyLeaseId: leaseId,
        operationId: randomUUID(),
        action: 'APPLY',
        requestedState: 'APPLY',
        resultState: 'PENDING',
      },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_OPERATION_EVIDENCE_CONFLICT' },
    });
    await db.policyOperation.update({
      where: { id: extra.id },
      data: {
        action: 'RESTORE',
        requestedState: 'RESTORE_BASELINE',
        resultState: 'COMPLETED',
      },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_OPERATION_EVIDENCE_CONFLICT' },
    });
    await db.policyOperation.update({
      where: { id: extra.id },
      data: { resultState: 'UNRESOLVED' },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).resolves.toMatchObject({ inspectionRevision: 1 });
  });

  it('requires review when a baseline entry is missing from the live configuration', async () => {
    const { fake, client, attempt, inspector } = await inspectionFixture();
    fake.userRules = fake.userRules.filter(
      (rule) => rule !== '||preexisting-malware.test^',
    );
    fake.userRules.push('||example.test^');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      inspection.findings[0].id,
      { inspectionRevision: 1, decision: 'REMOVE', reason: 'Reviewed' },
    );
    await expect(
      preflightService(client).preflight(
        actor(),
        scopeId,
        attempt.attemptId,
        1,
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PREFLIGHT_REVIEW_REQUIRED' },
    });
    expect(await db.policyRecoveryExecutionPlan.count()).toBe(0);
    const target = await db.policyTargetOwnership.findUniqueOrThrow({
      where: { targetKey: ADGUARD_MVP_TARGET },
    });
    expect(target).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: attempt.attemptId,
    });
  });

  it('rejects a preflight for a revision that is not the latest, then plans the latest', async () => {
    const { fake, attempt, inspector, preflight } =
      await decidedFixture('REMOVE');
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 2),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    const second = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    await decisionService().record(
      actor(),
      scopeId,
      attempt.attemptId,
      second.findings[0].id,
      { inspectionRevision: 2, decision: 'REMOVE', reason: 'Reviewed again' },
    );
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    const plan = await preflight.preflight(
      actor(),
      scopeId,
      attempt.attemptId,
      2,
    );
    expect(plan.decisionReferences).toEqual([
      expect.objectContaining({
        findingId: second.findings[0].id,
        decision: 'REMOVE',
      }),
    ]);
    expect(plan.expectedConfiguration.userRules).not.toContain(
      '||example.test^',
    );
    expect(fake.setRulesCalls).toBe(0);
  });

  it('records all decisions immutably and rejects repeat submissions', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^', '||second.test^');
    fake.blockedServices.ids.push('example-service');
    const inspection = await inspector.inspect(
      actor(),
      scopeId,
      attempt.attemptId,
    );
    expect(inspection.findings).toHaveLength(3);
    const decisions = ['KEEP', 'REMOVE', 'UNABLE_TO_DETERMINE'] as const;
    for (let index = 0; index < decisions.length; index++) {
      const result = await decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        inspection.findings[index].id,
        {
          inspectionRevision: 1,
          decision: decisions[index],
          reason: `review ${index}`,
        },
      );
      expect(result.decision).toBe(decisions[index]);
      expect(result.operatorId).toBe(userId);
    }
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        inspection.findings[0].id,
        { inspectionRevision: 1, decision: 'KEEP', reason: 'review 0' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_DECISION_ALREADY_RECORDED' },
    });
    const events = await db.auditEvent.findMany({
      where: {
        recoveryAttemptId: attempt.attemptId,
        action: 'RECOVERY_FINDING_DECISION',
      },
    });
    expect(events).toHaveLength(3);
    expect(
      events
        .map((e) => (e.recoveryDetails as { decision: string }).decision)
        .sort(),
    ).toEqual([...decisions].sort());
    await expect(
      db.auditEvent.delete({ where: { id: events[0].id } }),
    ).rejects.toThrow();
    expect(
      await db.policyRecoveryFinding.count({
        where: {
          recoveryAttemptId: attempt.attemptId,
          resolutionState: 'PENDING',
        },
      }),
    ).toBe(3);
    expect(fake.setRulesCalls).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('rejects unauthorized, stale, wrong and ineligible decisions', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const first = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    const findingId = first.findings[0].id;
    const input = {
      inspectionRevision: 1,
      decision: 'KEEP' as const,
      reason: 'reviewed',
    };
    await expect(
      decisionService().record(
        { id: userId, roles: ['TCH'] },
        scopeId,
        attempt.attemptId,
        findingId,
        input,
      ),
    ).rejects.toThrow();
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        randomUUID(),
        findingId,
        input,
      ),
    ).rejects.toThrow();
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        randomUUID(),
        input,
      ),
    ).rejects.toThrow();
    await db.policyRecoveryFinding.update({
      where: { id: findingId },
      data: { resolutionState: 'RESOLVED' },
    });
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        findingId,
        input,
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_FINDING_NOT_ELIGIBLE' },
    });
    await db.policyRecoveryFinding.update({
      where: { id: findingId },
      data: { resolutionState: 'PENDING' },
    });
    await inspector.inspect(actor(), scopeId, attempt.attemptId);
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        findingId,
        input,
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        findingId,
        input,
      ),
    ).rejects.toThrow();
    expect(
      await db.auditEvent.count({
        where: {
          recoveryAttemptId: attempt.attemptId,
          action: 'RECOVERY_FINDING_DECISION',
        },
      }),
    ).toBe(0);
  });

  it('serializes concurrent decisions and rejects decisions after ownership changes', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const finding = (
      await inspector.inspect(actor(), scopeId, attempt.attemptId)
    ).findings[0];
    const other = new PrismaClient();
    const input = {
      inspectionRevision: 1,
      decision: 'REMOVE' as const,
      reason: 'reviewed',
    };
    try {
      const results = await Promise.allSettled([
        decisionService().record(
          actor(),
          scopeId,
          attempt.attemptId,
          finding.id,
          input,
        ),
        decisionService(other).record(
          actor(),
          scopeId,
          attempt.attemptId,
          finding.id,
          input,
        ),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(
        await db.auditEvent.count({
          where: {
            recoveryAttemptId: attempt.attemptId,
            action: 'RECOVERY_FINDING_DECISION',
          },
        }),
      ).toBe(1);
      await db.policyTargetOwnership.update({
        where: { targetKey: ADGUARD_MVP_TARGET },
        data: { recoveryAttemptId: null, ownerToken: randomUUID() },
      });
      await expect(
        decisionService().record(
          actor(),
          scopeId,
          attempt.attemptId,
          finding.id,
          input,
        ),
      ).rejects.toMatchObject({
        response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
      });
      await db.policyTargetOwnership.delete({
        where: { targetKey: ADGUARD_MVP_TARGET },
      });
      await expect(
        decisionService().record(
          actor(),
          scopeId,
          attempt.attemptId,
          finding.id,
          input,
        ),
      ).rejects.toMatchObject({
        response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
      });
    } finally {
      await other.$disconnect();
    }
  });

  it('rolls back a decision if its transaction is interrupted after the audit insert', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^');
    const finding = (
      await inspector.inspect(actor(), scopeId, attempt.attemptId)
    ).findings[0];
    const wrapper = {
      $transaction: (
        callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        db.$transaction(async (tx) => {
          const intercepted = new Proxy(tx, {
            get(target, property) {
              if (property !== 'auditEvent')
                return Reflect.get(target, property) as unknown;
              return new Proxy(target.auditEvent, {
                get(delegate, key) {
                  if (key !== 'create')
                    return Reflect.get(delegate, key) as unknown;
                  return async (args: Prisma.AuditEventCreateArgs) => {
                    await delegate.create(args);
                    throw new Error('simulated interruption');
                  };
                },
              });
            },
          });
          return callback(intercepted);
        }),
    } as unknown as PrismaService;
    const service = new PolicyRecoveryDecisionService(
      wrapper,
      new PolicyLeaseService(db as unknown as PrismaService, ownership),
      ownership,
    );
    await expect(
      service.record(actor(), scopeId, attempt.attemptId, finding.id, {
        inspectionRevision: 1,
        decision: 'KEEP',
        reason: 'reviewed',
      }),
    ).rejects.toThrow('simulated interruption');
    expect(
      await db.auditEvent.count({
        where: {
          recoveryAttemptId: attempt.attemptId,
          action: 'RECOVERY_FINDING_DECISION',
        },
      }),
    ).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('persists revised ambiguous findings and never writes to AdGuard', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^', '||example.test^', '||admin.test^');
    fake.blockedServices.ids.push('example-service');
    const first = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    expect(first.inspectionRevision).toBe(1);
    expect(first.classification.ambiguous).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          value: '||example.test^',
          observedCount: 2,
          snapshotApplied: false,
        }),
        expect.objectContaining({ value: 'example-service' }),
      ]),
    );
    expect(first.classification.unrelated).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: '||admin.test^' }),
      ]),
    );
    fake.userRules = fake.userRules.filter((v) => v !== '||example.test^');
    const second = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    expect(second.inspectionRevision).toBe(2);
    expect(second.classification.missing).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: '||example.test^' }),
      ]),
    );
    const findings = await db.policyRecoveryFinding.findMany({
      where: { recoveryAttemptId: attempt.attemptId },
      orderBy: { inspectionRevision: 'asc' },
    });
    expect(findings.map((f) => f.inspectionRevision)).toEqual([1, 1, 2]);
    expect(fake.setRulesCalls).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('serializes concurrent inspections and blocks unauthorized or stale attempts', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    await expect(
      inspector.inspect(
        { id: userId, roles: ['TCH'] },
        scopeId,
        attempt.attemptId,
      ),
    ).rejects.toThrow();
    await expect(
      inspector.inspect(actor(), scopeId, randomUUID()),
    ).rejects.toThrow();
    let started!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.duringNextRulesRead = async () => {
      started();
      await held;
    };
    const first = inspector.inspect(actor(), scopeId, attempt.attemptId);
    await waiting;
    // No lock is held during the AdGuard read, so the second inspection
    // completes first; the paused one is then rejected and persists nothing.
    const second = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    expect(second.inspectionRevision).toBe(1);
    release();
    await expect(first).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_CONCURRENT' },
    });
    expect(
      await db.policyRecoveryInspectionSnapshot.count({
        where: { recoveryAttemptId: attempt.attemptId },
      }),
    ).toBe(1);
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    await expect(
      inspector.inspect(actor(), scopeId, attempt.attemptId),
    ).rejects.toThrow();
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('fails closed for missing baseline', async () => {
    const { verifyAuthentication, attempt, inspector } =
      await inspectionFixture();
    await db.policyLease.update({
      where: { id: leaseId },
      data: { originalConfiguration: { bad: true } },
    });
    await expect(
      inspector.inspect(actor(), scopeId, attempt.attemptId),
    ).rejects.toThrow();
    expect(await db.policyRecoveryFinding.count()).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
    expect(verifyAuthentication).not.toHaveBeenCalled();
  });

  it('fails closed when management authentication fails', async () => {
    const { client, attempt, inspector } = await inspectionFixture();
    jest
      .spyOn(client, 'verifyManagementAuthentication')
      .mockRejectedValue(new Error('offline'));
    await expect(
      inspector.inspect(actor(), scopeId, attempt.attemptId),
    ).rejects.toThrow();
    expect(await db.policyRecoveryFinding.count()).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('retains quarantine when the process stops during inspection', async () => {
    const { inspector, attempt } = await inspectionFixture();
    const script = `
      const { PrismaClient } = require('@prisma/client');
      const { PolicyTargetOwnershipService } = require('./src/modules/policy-enforcement/policy-target-ownership.service');
      const { PolicyLeaseService } = require('./src/modules/policy-enforcement/policy-lease.service');
      const { PolicyRecoveryInspectionService } = require('./src/modules/policy-enforcement/policy-recovery-inspection.service');
      const { AdGuardPolicyAdapter } = require('./src/adapters/adguard/adguard-policy.adapter');
      const db = new PrismaClient();
      const ownership = new PolicyTargetOwnershipService(db);
      const planner = new AdGuardPolicyAdapter({});
      const adapter = { planOwnedChanges: planner.planOwnedChanges.bind(planner), readBaseline: () => new Promise(() => process.stdout.write('READY\\n')) };
      const inspector = new PolicyRecoveryInspectionService(db, new PolicyLeaseService(db, ownership), ownership,
        { verifyManagementAuthentication: async () => {} }, { check: async () => ({ status: 'up' }) }, adapter);
      inspector.inspect({ id: process.env.TEST_RECOVERY_USER, roles: ['NET'] }, process.env.TEST_RECOVERY_SCOPE, process.env.TEST_RECOVERY_ATTEMPT).catch(() => process.exit(1));
    `;
    const child = spawn(
      process.execPath,
      ['-r', 'ts-node/register', '-e', script],
      {
        env: {
          ...process.env,
          TEST_RECOVERY_USER: userId,
          TEST_RECOVERY_SCOPE: scopeId,
          TEST_RECOVERY_ATTEMPT: attempt.attemptId,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.once('data', () => resolve());
        child.once('error', reject);
        child.once('exit', (code) =>
          reject(new Error(`Child exited before inspection: ${code}`)),
        );
      });
      const exited = new Promise<void>((resolve) =>
        child.once('exit', () => resolve()),
      );
      child.kill('SIGKILL');
      await exited;
      expect(
        (
          await db.policyTargetOwnership.findUniqueOrThrow({
            where: { targetKey: ADGUARD_MVP_TARGET },
          })
        ).state,
      ).toBe('UNRESOLVED');
      expect(await db.policyRecoveryFinding.count()).toBe(0);
      expect(await db.policyRecoveryInspectionSnapshot.count()).toBe(0);
      // The interrupted inspection leaves a durable start record only.
      expect(
        await db.auditEvent.count({
          where: {
            recoveryAttemptId: attempt.attemptId,
            action: 'RECOVERY_INSPECTION_STARTED',
          },
        }),
      ).toBe(1);
      expect(
        (await inspector.inspect(actor(), scopeId, attempt.attemptId))
          .inspectionRevision,
      ).toBe(1);
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
    }
  }, 30000);

  async function currentOwnerToken() {
    return (
      await db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      })
    ).ownerToken;
  }

  async function assertPlanCurrent(
    preflight: PolicyRecoveryPreflightService,
    attemptId: string,
    planId: string,
    token?: string,
  ) {
    const owner = token ?? (await currentOwnerToken());
    return db.$transaction((tx) =>
      preflight.assertPlanCurrent(tx, attemptId, planId, owner),
    );
  }

  it('holds no database lock while inspection reads AdGuard', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    const gate = pauseNextRulesRead(fake);
    const pending = inspector.inspect(actor(), scopeId, attempt.attemptId);
    await gate.ready;
    // NOWAIT fails immediately (55P03) if any transaction holds the row lock.
    await expect(
      db.$transaction(
        (tx) =>
          tx.$queryRaw`SELECT target_key FROM policy_target_ownership WHERE target_key = ${ADGUARD_MVP_TARGET} FOR UPDATE NOWAIT`,
      ),
    ).resolves.toHaveLength(1);
    gate.release();
    expect((await pending).inspectionRevision).toBe(1);
  });

  it('commits a decision recorded during an inspection read before the new revision', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    fake.userRules.push('||example.test^', '||second.test^');
    const first = await inspector.inspect(actor(), scopeId, attempt.attemptId);
    expect(first.findings).toHaveLength(2);
    const gate = pauseNextRulesRead(fake);
    const pending = inspector.inspect(actor(), scopeId, attempt.attemptId);
    await gate.ready;
    // Not blocked by the in-flight inspection: it holds no lock.
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        first.findings[0].id,
        { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
      ),
    ).resolves.toMatchObject({ inspectionRevision: 1 });
    gate.release();
    expect((await pending).inspectionRevision).toBe(2);
    // The decision belongs to revision 1, which is no longer current.
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        first.findings[1].id,
        { inspectionRevision: 1, decision: 'KEEP', reason: 'Reviewed' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
  });

  it('lets a preflight commit during an inspection read, then invalidates its plan', async () => {
    const { fake, attempt, inspector, preflight } = await decidedFixture();
    // decidedFixture recorded a KEEP for revision 1; inspect again, pausing the read.
    const gate = pauseNextRulesRead(fake);
    const pending = inspector.inspect(actor(), scopeId, attempt.attemptId);
    await gate.ready;
    const plan = await preflight.preflight(
      actor(),
      scopeId,
      attempt.attemptId,
      1,
    );
    await expect(
      assertPlanCurrent(preflight, attempt.attemptId, plan.id),
    ).resolves.toMatchObject({ id: plan.id });
    gate.release();
    expect((await pending).inspectionRevision).toBe(2);
    // The newer inspection invalidates the earlier plan and its decisions.
    await expect(
      assertPlanCurrent(preflight, attempt.attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attempt.attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
  });

  it('rejects an inspection whose recovery owner changed during the AdGuard read', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    const gate = pauseNextRulesRead(fake);
    const pending = inspector.inspect(actor(), scopeId, attempt.attemptId);
    await gate.ready;
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: randomUUID() },
    });
    gate.release();
    await expect(pending).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
    });
    expect(await db.policyRecoveryInspectionSnapshot.count()).toBe(0);
    expect(await db.policyRecoveryFinding.count()).toBe(0);
    expect(
      await db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      }),
    ).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: attempt.attemptId,
    });
  });

  it('rejects an inspection whose lease evidence changed during the AdGuard read', async () => {
    const { fake, attempt, inspector } = await inspectionFixture();
    const gate = pauseNextRulesRead(fake);
    const pending = inspector.inspect(actor(), scopeId, attempt.attemptId);
    await gate.ready;
    await db.policyOperation.create({
      data: {
        policyLeaseId: leaseId,
        operationId: randomUUID(),
        action: 'RESTORE',
        requestedState: 'RESTORE_BASELINE',
        resultState: 'PENDING',
      },
    });
    gate.release();
    await expect(pending).rejects.toMatchObject({
      response: { code: 'RECOVERY_INSPECTION_STALE' },
    });
    expect(await db.policyRecoveryInspectionSnapshot.count()).toBe(0);
  });

  it('treats only the newest plan of the latest revision under the same owner as current', async () => {
    const { attempt, preflight } = await decidedFixture();
    const older = await preflight.preflight(
      actor(),
      scopeId,
      attempt.attemptId,
      1,
    );
    const newer = await preflight.preflight(
      actor(),
      scopeId,
      attempt.attemptId,
      1,
    );
    expect(older.ownerTokenDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(older)).not.toContain(await currentOwnerToken());
    await expect(
      assertPlanCurrent(preflight, attempt.attemptId, older.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    await expect(
      assertPlanCurrent(preflight, attempt.attemptId, newer.id),
    ).resolves.toMatchObject({ id: newer.id });
    await expect(
      assertPlanCurrent(preflight, attempt.attemptId, newer.id, randomUUID()),
    ).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
    });
    // A rotated owner token also makes the stored plan's owner binding stale.
    const rotated = randomUUID();
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: rotated },
    });
    await expect(
      assertPlanCurrent(preflight, attempt.attemptId, newer.id, rotated),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
  });

  it('audits rejected inspections, decisions and preflights without sensitive details', async () => {
    const { fake, attempt, inspector, preflight } = await decidedFixture();
    const findings = await db.policyRecoveryFinding.findMany({
      where: { recoveryAttemptId: attempt.attemptId },
    });
    await expect(
      inspector.inspect(
        { id: userId, roles: ['TCH'] },
        scopeId,
        attempt.attemptId,
      ),
    ).rejects.toMatchObject({ response: { code: 'ACCESS_DENIED' } });
    await expect(
      decisionService().record(
        actor(),
        scopeId,
        attempt.attemptId,
        findings[0].id,
        {
          inspectionRevision: 1,
          decision: 'REMOVE',
          reason: 'private operator note',
        },
      ),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_DECISION_ALREADY_RECORDED' },
    });
    await expect(
      preflight.preflight(
        { id: userId, roles: ['TCH'] },
        scopeId,
        attempt.attemptId,
        1,
      ),
    ).rejects.toMatchObject({ response: { code: 'ACCESS_DENIED' } });
    fake.unreachable = true;
    await expect(
      inspector.inspect(actor(), scopeId, attempt.attemptId),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ADGUARD_HEALTH_FAILED' },
    });
    // An attempt that does not exist cannot be referenced, so nothing is written.
    const before = await db.auditEvent.count();
    await expect(
      inspector.inspect(actor(), scopeId, randomUUID()),
    ).rejects.toThrow();
    expect(await db.auditEvent.count()).toBe(before);
    const events = await db.auditEvent.findMany({
      where: {
        recoveryAttemptId: attempt.attemptId,
        action: { endsWith: '_REJECTED' },
      },
      orderBy: { occurredAt: 'asc' },
    });
    expect(
      events.map((event) => [
        event.action,
        (event.recoveryDetails as { code: string }).code,
      ]),
    ).toEqual([
      ['RECOVERY_INSPECTION_REJECTED', 'ACCESS_DENIED'],
      ['RECOVERY_DECISION_REJECTED', 'RECOVERY_DECISION_ALREADY_RECORDED'],
      ['RECOVERY_PREFLIGHT_REJECTED', 'ACCESS_DENIED'],
      ['RECOVERY_INSPECTION_REJECTED', 'RECOVERY_ADGUARD_HEALTH_FAILED'],
    ]);
    const decisionRejection = events[1].recoveryDetails as Record<
      string,
      unknown
    >;
    expect(decisionRejection).toEqual({
      schemaVersion: 1,
      code: 'RECOVERY_DECISION_ALREADY_RECORDED',
      httpStatus: 409,
      inspectionRevision: 1,
      findingId: findings[0].id,
    });
    expect(JSON.stringify(events.map((e) => e.recoveryDetails))).not.toContain(
      'private operator note',
    );
    expect(events.every((e) => e.outcome === 'FAILED')).toBe(true);
  });

  it('rejects non-NET, missing grant, and missing attestations without acquiring', async () => {
    await expect(
      recovery.initiate({ id: userId, roles: ['TCH'] }, scopeId, confirmed),
    ).rejects.toThrow();
    await expect(
      recovery.initiate(actor(), scopeId, {
        ...confirmed,
        previousWorkersStopped: false,
      }),
    ).rejects.toThrow();
    await expect(
      recovery.initiate(actor(), scopeId, {
        ...confirmed,
        adguardStoppedAndRestarted: false,
      }),
    ).rejects.toThrow();
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    await expect(
      recovery.initiate(actor(), scopeId, confirmed),
    ).rejects.toThrow();
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).ownerToken,
    ).toBe('prior-owner');
    expect(await db.policyRecoveryAttempt.count()).toBe(0);
  });

  it('records attestations and audit while preserving quarantine and blocking ordinary acquisition', async () => {
    const result = await recovery.initiate(actor(), scopeId, confirmed);
    const target = await db.policyTargetOwnership.findUniqueOrThrow({
      where: { targetKey: ADGUARD_MVP_TARGET },
    });
    const attempt = await db.policyRecoveryAttempt.findUniqueOrThrow({
      where: { id: result.attemptId },
    });
    expect(target.state).toBe('UNRESOLVED');
    expect(target.recoveryAttemptId).toBe(attempt.id);
    expect(target.ownerToken).not.toBe('prior-owner');
    expect(attempt.policyLeaseId).toBe(leaseId);
    expect(attempt.initiatedByUserId).toBe(userId);
    expect(attempt.workersStoppedAttestedAt).toBeInstanceOf(Date);
    expect(attempt.adguardRestartAttestedAt).toBeInstanceOf(Date);
    expect(
      await db.auditEvent.count({
        where: { recoveryAttemptId: attempt.id, action: 'RECOVERY_INITIATED' },
      }),
    ).toBe(1);
    await expect(ownership.acquire()).rejects.toThrow();
    await expect(ownership.release('prior-owner')).rejects.toThrow();
    await expect(
      ownership.transitionRecovery('prior-owner', attempt.id, 'FAILED'),
    ).rejects.toThrow();
    expect(
      await db.auditEvent.count({
        where: {
          recoveryAttemptId: attempt.id,
          action: 'RECOVERY_OWNER_REJECTED',
        },
      }),
    ).toBe(1);
    await ownership.transitionRecovery(
      target.ownerToken,
      attempt.id,
      'VERIFYING',
    );
    expect(
      (
        await db.policyRecoveryAttempt.findUniqueOrThrow({
          where: { id: attempt.id },
        })
      ).status,
    ).toBe('VERIFYING');
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).state,
    ).toBe('UNRESOLVED');
  });

  it('two independent clients cannot start concurrent recoveries', async () => {
    const otherDb = new PrismaClient();
    const otherOwnership = new PolicyTargetOwnershipService(
      otherDb as unknown as PrismaService,
    );
    const other = new PolicyRecoveryService(
      otherDb as unknown as PrismaService,
      new PolicyLeaseService(
        otherDb as unknown as PrismaService,
        otherOwnership,
      ),
      otherOwnership,
    );
    try {
      const results = await Promise.allSettled([
        recovery.initiate(actor(), scopeId, confirmed),
        other.initiate(actor(), scopeId, confirmed),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(await db.policyRecoveryAttempt.count()).toBe(1);
      expect(
        await db.auditEvent.count({
          where: { action: 'RECOVERY_INITIATION_REJECTED' },
        }),
      ).toBe(1);
    } finally {
      await otherDb.$disconnect();
    }
  });

  it('refuses active or missing targets and rolls back incomplete attempts', async () => {
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { state: 'ACTIVE' },
    });
    await expect(
      recovery.initiate(actor(), scopeId, confirmed),
    ).rejects.toThrow();
    expect(await db.policyRecoveryAttempt.count()).toBe(0);
    await db.policyTargetOwnership.delete({
      where: { targetKey: ADGUARD_MVP_TARGET },
    });
    await expect(
      recovery.initiate(actor(), scopeId, confirmed),
    ).rejects.toThrow();
    expect(await db.policyRecoveryAttempt.count()).toBe(0);
  });

  it('rejects a granted scope that does not own the unresolved lease', async () => {
    const other = await db.enforcementScope.create({
      data: {
        name: 'Other scope',
        adapterType: 'ADGUARD_HOME',
        networkSelector: 'other',
        status: 'ACTIVE',
      },
    });
    await db.userScopeGrant.create({
      data: { userId, scopeId: other.id, grantedBy: userId },
    });
    await expect(
      recovery.initiate(actor(), other.id, confirmed),
    ).rejects.toThrow();
    expect(await db.policyRecoveryAttempt.count()).toBe(0);
    expect(
      (
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        })
      ).ownerToken,
    ).toBe('prior-owner');
  });

  it('rolls back the attempt and ownership if its transaction fails', async () => {
    jest
      .spyOn(ownership, 'acquireRecovery')
      .mockImplementation(async (tx, id) => {
        await PolicyTargetOwnershipService.prototype.acquireRecovery.call(
          ownership,
          tx,
          id,
        );
        throw new Error('simulated transaction failure');
      });
    await expect(
      recovery.initiate(actor(), scopeId, confirmed),
    ).rejects.toThrow('simulated transaction failure');
    const target = await db.policyTargetOwnership.findUniqueOrThrow({
      where: { targetKey: ADGUARD_MVP_TARGET },
    });
    expect(target.state).toBe('UNRESOLVED');
    expect(target.ownerToken).toBe('prior-owner');
    expect(target.recoveryAttemptId).toBeNull();
    expect(await db.policyRecoveryAttempt.count()).toBe(0);
  });

  it('keeps ownership quarantined after the initiating process is killed', async () => {
    const script = `
      const { PrismaClient } = require('@prisma/client');
      const { PolicyTargetOwnershipService } = require('./src/modules/policy-enforcement/policy-target-ownership.service');
      const { PolicyLeaseService } = require('./src/modules/policy-enforcement/policy-lease.service');
      const { PolicyRecoveryService } = require('./src/modules/policy-enforcement/policy-recovery.service');
      const db = new PrismaClient();
      const ownership = new PolicyTargetOwnershipService(db);
      const recovery = new PolicyRecoveryService(db, new PolicyLeaseService(db, ownership), ownership);
      recovery.initiate({ id: process.env.TEST_RECOVERY_USER, roles: ['NET'] }, process.env.TEST_RECOVERY_SCOPE,
        { previousWorkersStopped: true, adguardStoppedAndRestarted: true })
        .then(() => { process.stdout.write('READY\\n'); setInterval(() => {}, 1000); })
        .catch(() => process.exit(1));
    `;
    const child = spawn(
      process.execPath,
      ['-r', 'ts-node/register', '-e', script],
      {
        env: {
          ...process.env,
          TEST_RECOVERY_USER: userId,
          TEST_RECOVERY_SCOPE: scopeId,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.once('data', () => resolve());
        child.once('error', reject);
        child.once('exit', (code) =>
          reject(new Error(`Child exited before acquisition: ${code}`)),
        );
      });
      const exited = new Promise<void>((resolve) =>
        child.once('exit', () => resolve()),
      );
      child.kill('SIGKILL');
      await exited;
      const target = await db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      });
      expect(target.state).toBe('UNRESOLVED');
      expect(target.recoveryAttemptId).not.toBeNull();
      await expect(
        recovery.initiate(actor(), scopeId, confirmed),
      ).rejects.toThrow();
      await expect(ownership.acquire()).rejects.toThrow();
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
    }
  }, 30000);
});
