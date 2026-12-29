import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../src/common/database/prisma.service';
import { AdGuardUnavailableError } from '../../../src/adapters/adguard/adguard.client';
import { AdGuardHealthService } from '../../../src/adapters/adguard/adguard-health.service';
import { AdGuardPolicyAdapter } from '../../../src/adapters/adguard/adguard-policy.adapter';
import { PolicyLeaseService } from '../../../src/modules/policy-enforcement/policy-lease.service';
import { PolicyTargetOwnershipService } from '../../../src/modules/policy-enforcement/policy-target-ownership.service';
import { PolicyRecoveryService } from '../../../src/modules/policy-enforcement/policy-recovery.service';
import { PolicyRecoveryInspectionService } from '../../../src/modules/policy-enforcement/policy-recovery-inspection.service';
import { PolicyRecoveryDecisionService } from '../../../src/modules/policy-enforcement/policy-recovery-decision.service';
import { PolicyRecoveryPreflightService } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';
import { PolicyRecoveryExecutionService } from '../../../src/modules/policy-enforcement/policy-recovery-execution.service';
import { PolicyRecoveryVerificationService } from '../../../src/modules/policy-enforcement/policy-recovery-verification.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { assignNetRole } from '../../fixtures/staff-role';

type Decision = 'KEEP' | 'REMOVE';
const BASELINE_RULES = ['@@||school.local^', '||preexisting-malware.test^'];

// Random identifiers and digests can contain "401" by chance, so leak checks
// read only the text an event could carry an adapter error or a rule in: its
// keys, numbers and every string that is not an exact UUID or SHA-256 digest.
const RANDOM_VALUE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64})$/i;
function readableText(value: unknown): string[] {
  if (typeof value === 'string') return RANDOM_VALUE.test(value) ? [] : [value];
  if (typeof value === 'number' || typeof value === 'bigint') {
    return [String(value)];
  }
  if (Array.isArray(value)) return value.flatMap(readableText);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, v]) => [
      key,
      ...readableText(v),
    ]);
  }
  return [];
}

describe('Recovery verification (PostgreSQL, fake AdGuard)', () => {
  let schema: IsolatedPolicySchema;
  let db: PrismaClient;
  let ownership: PolicyTargetOwnershipService;
  let userId: string;
  let scopeId: string;
  let leaseId: string;
  const actor = () => ({ id: userId, roles: ['NET' as const] });
  const prisma = () => db as unknown as PrismaService;

  beforeEach(async () => {
    schema = new IsolatedPolicySchema();
    await schema.create();
    db = new PrismaClient();
    ownership = new PolicyTargetOwnershipService(prisma());
    const user = await db.user.create({
      data: {
        username: `verification-${randomUUID()}`,
        fullName: 'Operator',
        accountStatus: 'ACTIVE',
      },
    });
    const scope = await db.enforcementScope.create({
      data: {
        name: 'Verification scope',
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
        title: 'Verification test',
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

  function services(fake: FakeAdGuardServer, client = fake.asClient()) {
    client.verifyManagementAuthentication = jest
      .fn()
      .mockResolvedValue(undefined);
    const leases = new PolicyLeaseService(prisma(), ownership);
    const adapter = new AdGuardPolicyAdapter(client);
    const health = new AdGuardHealthService(client);
    const preflight = new PolicyRecoveryPreflightService(
      prisma(),
      leases,
      ownership,
      client,
      health,
      adapter,
    );
    return {
      client,
      inspector: new PolicyRecoveryInspectionService(
        prisma(),
        leases,
        ownership,
        client,
        health,
        adapter,
      ),
      decisions: new PolicyRecoveryDecisionService(prisma(), leases, ownership),
      preflight,
      executor: new PolicyRecoveryExecutionService(
        prisma(),
        leases,
        ownership,
        client,
        health,
        adapter,
        preflight,
      ),
      verifier: new PolicyRecoveryVerificationService(
        prisma(),
        leases,
        ownership,
        client,
        health,
        adapter,
        preflight,
      ),
    };
  }

  /**
   * A quarantined lease whose planned entries are live in fake AdGuard, an
   * inspected attempt, the given decisions and a current preflight plan.
   * Live: baseline rules, ||example.test^, ||second.test^, an admin rule,
   * and the planned `example-service` beside the baseline `tiktok`.
   */
  async function readyPlan(
    choose: Record<string, Decision> = {
      '||example.test^': 'REMOVE',
      '||second.test^': 'KEEP',
      'example-service': 'REMOVE',
    },
    extraRules: string[] = [],
  ) {
    const fake = new FakeAdGuardServer();
    const svc = services(fake);
    const baseline = await new AdGuardPolicyAdapter(svc.client).readBaseline(
      'test',
    );
    expect(
      await new PolicyLeaseService(prisma(), ownership).persistBaselineOnce(
        leaseId,
        baseline,
      ),
    ).toBe(true);
    await db.policyLease.update({
      where: { id: leaseId },
      data: {
        ownedChanges: {
          schemaVersion: 1,
          changes: [
            { kind: 'USER_RULE', value: '||example.test^', applied: null },
            { kind: 'USER_RULE', value: '||second.test^', applied: true },
            {
              kind: 'BLOCKED_SERVICE',
              value: 'example-service',
              applied: null,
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
    const attempt = await new PolicyRecoveryService(
      prisma(),
      new PolicyLeaseService(prisma(), ownership),
      ownership,
    ).initiate(actor(), scopeId, {
      previousWorkersStopped: true,
      adguardStoppedAndRestarted: true,
    });
    fake.userRules.push(
      '||example.test^',
      '||second.test^',
      '||admin.test^',
      ...extraRules,
    );
    fake.blockedServices.ids.push('example-service');
    const plan = await decideAndPlan(svc, attempt.attemptId, choose);
    return { fake, ...svc, attemptId: attempt.attemptId, plan };
  }

  async function decideAndPlan(
    svc: ReturnType<typeof services>,
    attemptId: string,
    choose: Record<string, Decision>,
  ) {
    const inspection = await svc.inspector.inspect(actor(), scopeId, attemptId);
    for (const finding of inspection.findings)
      await svc.decisions.record(actor(), scopeId, attemptId, finding.id, {
        inspectionRevision: inspection.inspectionRevision,
        decision: choose[finding.value] ?? 'KEEP',
        reason: 'Reviewed by operator',
      });
    return svc.preflight.preflight(
      actor(),
      scopeId,
      attemptId,
      inspection.inspectionRevision,
    );
  }

  async function state(attemptId: string) {
    const [attempt, target, lease, events, operations] = await Promise.all([
      db.policyRecoveryAttempt.findUniqueOrThrow({ where: { id: attemptId } }),
      db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      }),
      db.policyLease.findUniqueOrThrow({ where: { id: leaseId } }),
      db.auditEvent.findMany({
        where: {
          recoveryAttemptId: attemptId,
          action: { startsWith: 'RECOVERY_VERIFICATION_' },
        },
        orderBy: { occurredAt: 'asc' },
      }),
      db.policyOperation.count({ where: { policyLeaseId: leaseId } }),
    ]);
    return {
      status: attempt.status,
      completedAt: attempt.completedAt,
      target,
      leaseState: lease.leaseState,
      operations,
      events: events.map((e) => ({
        action: e.action,
        outcome: e.outcome,
        details: e.recoveryDetails as Record<string, unknown>,
      })),
    };
  }

  function pause(install: (hook: () => Promise<void>) => void): {
    ready: Promise<void>;
    release: () => void;
  } {
    let started!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    install(async () => {
      started();
      await held;
    });
    return { ready, release };
  }

  async function expectQuarantined(attemptId: string) {
    const s = await state(attemptId);
    expect(s.target).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: attemptId,
    });
    expect(s.leaseState).toBe('UNRESOLVED');
    expect(s.completedAt).toBeNull();
    expect(s.status).not.toBe('COMPLETED');
    return s;
  }

  /** Live after the default plan executes: baseline, KEEP and admin rules; `tiktok`. */
  const EXECUTED_RULES = [...BASELINE_RULES, '||second.test^', '||admin.test^'];

  /** The attempt is VERIFYING with RECOVERY_EXECUTION_COMPLETED for `plan`. */
  async function executed(...args: Parameters<typeof readyPlan>) {
    const ready = await readyPlan(...args);
    await ready.executor.execute(
      actor(),
      scopeId,
      ready.attemptId,
      ready.plan.id,
    );
    return { ...ready, writesAfterExecution: writes(ready.fake) };
  }

  const writes = (fake: FakeAdGuardServer) =>
    fake.setRulesCalls + fake.updateServicesCalls;

  const results = (s: Awaited<ReturnType<typeof state>>) =>
    s.events.filter(
      (e) =>
        e.action === 'RECOVERY_VERIFICATION_PASSED' ||
        e.action === 'RECOVERY_VERIFICATION_FAILED',
    );

  /** A recorded failed verification: quarantined, reopened for inspection. */
  async function expectFailed(
    attemptId: string,
    code: string,
    differences: string[] = [],
  ) {
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('INSPECTING');
    const [failed] = results(s);
    expect(results(s)).toHaveLength(1);
    expect(failed).toMatchObject({
      action: 'RECOVERY_VERIFICATION_FAILED',
      outcome: 'FAILED',
      details: { result: 'FAILED', code, reopenedForInspection: true },
    });
    const categories = failed.details.categories as Record<string, string>;
    for (const category of differences)
      expect(categories[category]).toBe('DIFFERED');
    return { s, failed };
  }

  it('verifies the expected configuration read-only and keeps the target quarantined', async () => {
    const { fake, verifier, attemptId, plan, writesAfterExecution } =
      await executed();
    const before = await state(attemptId);
    const result = await verifier.verify(actor(), scopeId, attemptId, plan.id);
    expect(result).toMatchObject({
      planId: plan.id,
      status: 'VERIFYING',
      result: 'VERIFIED_AWAITING_FINALIZATION',
      differences: [],
    });
    expect(writes(fake)).toBe(writesAfterExecution);
    // Baseline, KEEP and unrelated entries present; REMOVE entries absent.
    expect(fake.userRules).toEqual(EXECUTED_RULES);
    expect(fake.blockedServices).toEqual({
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    });
    const after = await expectQuarantined(attemptId);
    expect(after.status).toBe('VERIFYING');
    expect(after.target.ownerToken).toBe(before.target.ownerToken);
    expect(after.operations).toBe(before.operations);
    expect(after.events.map((e) => e.action)).toEqual([
      'RECOVERY_VERIFICATION_STARTED',
      'RECOVERY_VERIFICATION_PASSED',
    ]);
    const passed = after.events[1];
    expect(passed).toMatchObject({
      outcome: 'CONFIRMED',
      details: {
        schemaVersion: 1,
        verificationId: result.verificationId,
        executionId: result.executionId,
        planId: plan.id,
        inspectionRevision: 1,
        result: 'PASSED',
        reopenedForInspection: false,
        missingEntries: 0,
        unexpectedEntries: 0,
        userRuleCount: EXECUTED_RULES.length,
        blockedServiceCount: 1,
      },
    });
    expect(passed.details.observedDigest).toBe(passed.details.expectedDigest);
    expect(
      Object.values(passed.details.categories as Record<string, string>),
    ).toEqual(Array(11).fill('MATCHED'));
    const audit = JSON.stringify(after.events);
    expect(audit).not.toContain('test^');
    expect(audit).not.toContain('tiktok');
    expect(audit).not.toContain(after.target.ownerToken);
  });

  it('cannot release ownership or finalize, even when verified repeatedly', async () => {
    const { executor, inspector, verifier, attemptId, plan } = await executed();
    await verifier.verify(actor(), scopeId, attemptId, plan.id);
    await verifier.verify(actor(), scopeId, attemptId, plan.id);
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('VERIFYING');
    expect(results(s).map((e) => e.details.sequence)).toEqual([1, 2]);
    // Verification does not reopen execution, inspection or decisions.
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_IN_PROGRESS_OR_DONE' },
    });
    await expect(
      inspector.inspect(actor(), scopeId, attemptId),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    expect(
      await db.policyRecoveryAttempt.count({ where: { status: 'COMPLETED' } }),
    ).toBe(0);
  });

  it('verifies duplicate copies exactly and detects a lost copy', async () => {
    const { fake, verifier, attemptId, plan } = await executed(undefined, [
      '||admin.test^',
    ]);
    expect(fake.userRules.filter((r) => r === '||admin.test^')).toHaveLength(2);
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).resolves.toMatchObject({ result: 'VERIFIED_AWAITING_FINALIZATION' });
    fake.userRules.splice(fake.userRules.lastIndexOf('||admin.test^'), 1);
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'RECOVERY_VERIFICATION_MISMATCH',
        status: 'INSPECTING',
        differences: expect.arrayContaining(['UNRELATED_ENTRIES']) as unknown,
      },
    });
    const s = await expectQuarantined(attemptId);
    expect(results(s).at(-1)?.details).toMatchObject({
      missingEntries: 1,
      unexpectedEntries: 0,
    });
  });

  it.each([
    [
      'an unexpected administrator entry',
      (f: FakeAdGuardServer) => f.userRules.push('||late-admin.test^'),
      ['NO_UNEXPECTED_ENTRIES', 'USER_RULES', 'COMPLETE_CONFIGURATION'],
    ],
    [
      'a removed entry that came back',
      (f: FakeAdGuardServer) => f.blockedServices.ids.push('example-service'),
      ['REMOVED_ENTRIES', 'NO_UNEXPECTED_ENTRIES', 'BLOCKED_SERVICES'],
    ],
    [
      'a missing KEEP entry',
      (f: FakeAdGuardServer) => {
        f.userRules = f.userRules.filter((r) => r !== '||second.test^');
      },
      ['KEPT_ENTRIES', 'USER_RULES'],
    ],
    [
      'a missing baseline entry',
      (f: FakeAdGuardServer) => {
        f.userRules = f.userRules.filter((r) => r !== BASELINE_RULES[1]);
      },
      ['BASELINE_ENTRIES', 'USER_RULES'],
    ],
    [
      'a changed blocked-service schedule',
      (f: FakeAdGuardServer) => {
        f.blockedServices.schedule = { time_zone: 'UTC' };
      },
      ['BLOCKED_SERVICES_SCHEDULE', 'COMPLETE_CONFIGURATION'],
    ],
  ])(
    'fails safely on %s without repairing AdGuard',
    async (_name, change, differences) => {
      const { fake, verifier, attemptId, plan, writesAfterExecution } =
        await executed();
      change(fake);
      await expect(
        verifier.verify(actor(), scopeId, attemptId, plan.id),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'RECOVERY_VERIFICATION_MISMATCH' },
      });
      expect(writes(fake)).toBe(writesAfterExecution);
      const { failed } = await expectFailed(
        attemptId,
        'RECOVERY_VERIFICATION_MISMATCH',
        differences,
      );
      expect(failed.details.observedDigest).not.toBe(
        failed.details.expectedDigest,
      );
    },
  );

  it.each([
    [
      'authentication failure',
      'RECOVERY_VERIFICATION_AUTH_FAILED',
      (r: Awaited<ReturnType<typeof executed>>) => {
        r.client.verifyManagementAuthentication = jest
          .fn()
          .mockRejectedValue(new Error('401'));
      },
    ],
    [
      'protection disabled (health failure)',
      'RECOVERY_VERIFICATION_UNHEALTHY',
      (r: Awaited<ReturnType<typeof executed>>) => {
        r.fake.filteringEnabled = false;
      },
    ],
    [
      'an unreachable AdGuard',
      'RECOVERY_VERIFICATION_UNHEALTHY',
      (r: Awaited<ReturnType<typeof executed>>) => {
        r.fake.unreachable = true;
      },
    ],
    [
      'a read timeout',
      'RECOVERY_VERIFICATION_READ_FAILED',
      (r: Awaited<ReturnType<typeof executed>>) => {
        r.client.getBlockedServices = jest
          .fn()
          .mockRejectedValue(new AdGuardUnavailableError('Request timed out'));
      },
    ],
  ])('never passes on %s', async (_name, code, breakIt) => {
    const ready = await executed();
    breakIt(ready);
    await expect(
      ready.verifier.verify(actor(), scopeId, ready.attemptId, ready.plan.id),
    ).rejects.toMatchObject({ status: 503, response: { code } });
    expect(writes(ready.fake)).toBe(ready.writesAfterExecution);
    const { failed } = await expectFailed(ready.attemptId, code);
    expect(
      Object.values(failed.details.categories as Record<string, string>),
    ).toEqual(Array(11).fill('NOT_CHECKED'));
    expect(failed.details.observedDigest).toBeUndefined();
    for (const text of readableText(failed)) {
      expect(text).not.toMatch(/timed out|401|unreachable/i);
    }
  });

  it('requires a fresh inspection, decisions, preflight and execution after a failure', async () => {
    const r = await executed();
    r.fake.userRules.push('||late-admin.test^');
    await expect(
      r.verifier.verify(actor(), scopeId, r.attemptId, r.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_MISMATCH' },
    });
    await expect(
      r.verifier.verify(actor(), scopeId, r.attemptId, r.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    const next = await decideAndPlan(r, r.attemptId, {});
    await r.executor.execute(actor(), scopeId, r.attemptId, next.id);
    // The old plan is no longer the executed, current plan.
    await expect(
      r.verifier.verify(actor(), scopeId, r.attemptId, r.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    await expect(
      r.verifier.verify(actor(), scopeId, r.attemptId, next.id),
    ).resolves.toMatchObject({
      inspectionRevision: 2,
      result: 'VERIFIED_AWAITING_FINALIZATION',
    });
    expect((await expectQuarantined(r.attemptId)).status).toBe('VERIFYING');
  });

  it('rejects verification before execution and while execution is running', async () => {
    const { fake, executor, verifier, attemptId, plan } = await readyPlan();
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    const gate = pause((hook) => {
      fake.beforeNextSetRules = hook;
    });
    const running = executor.execute(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_NOT_COMPLETED' },
    });
    gate.release();
    await running;
    const s = await state(attemptId);
    expect(results(s)).toHaveLength(0);
    expect(s.events.map((e) => e.details.code)).toEqual([
      'RECOVERY_ATTEMPT_NOT_ELIGIBLE',
      'RECOVERY_EXECUTION_NOT_COMPLETED',
    ]);
  });

  it('rejects an interrupted execution that has only a start event, and leaves it blocked', async () => {
    const { fake, executor, verifier, attemptId, plan } = await readyPlan();
    // Exactly what a crash after the start transaction leaves behind.
    await (
      executor as unknown as {
        start: (...args: unknown[]) => Promise<unknown>;
      }
    ).start(actor(), scopeId, attemptId, plan.id);
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_NOT_COMPLETED' },
    });
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('VERIFYING');
    expect(results(s)).toHaveLength(0);
    expect(writes(fake)).toBe(0);
  });

  it('rejects verification after a failed execution', async () => {
    const { fake, executor, verifier, attemptId, plan } = await readyPlan();
    fake.failNextSetRulesCount = 1;
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_WRITE_UNCERTAIN' },
    });
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    expect(results(await expectQuarantined(attemptId))).toHaveLength(0);
  });

  it('rejects a stale plan id and a changed owner token', async () => {
    const { verifier, attemptId } = await executed();
    await expect(
      verifier.verify(actor(), scopeId, attemptId, randomUUID()),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    const current = await db.policyRecoveryExecutionPlan.findFirstOrThrow({
      where: { recoveryAttemptId: attemptId },
    });
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: randomUUID() },
    });
    // The plan is bound to the previous owner token's digest.
    await expect(
      verifier.verify(actor(), scopeId, attemptId, current.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('VERIFYING');
    expect(results(s)).toHaveLength(0);
  });

  it('rejects non-NET users and revoked grants', async () => {
    const { verifier, attemptId, plan } = await executed();
    await expect(
      verifier.verify(
        { id: userId, roles: ['TEACHER'] },
        scopeId,
        attemptId,
        plan.id,
      ),
    ).rejects.toMatchObject({ response: { code: 'ACCESS_DENIED' } });
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({ response: { code: 'SCOPE_ACCESS_DENIED' } });
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('VERIFYING');
    expect(results(s)).toHaveLength(0);
  });

  it.each([
    [
      'the grant is revoked',
      'SCOPE_ACCESS_DENIED',
      () =>
        db.userScopeGrant.updateMany({
          where: { userId, scopeId },
          data: { revokedAt: new Date(), revokedBy: userId },
        }),
    ],
    [
      'the owner token changes',
      'ADGUARD_TARGET_OWNER_LOST',
      () =>
        db.policyTargetOwnership.update({
          where: { targetKey: ADGUARD_MVP_TARGET },
          data: { ownerToken: randomUUID() },
        }),
    ],
  ])(
    'records no result when %s during the AdGuard read',
    async (_name, code, change) => {
      const { fake, verifier, attemptId, plan } = await executed();
      const gate = pause((hook) => {
        fake.duringNextRulesRead = hook;
      });
      const running = verifier.verify(actor(), scopeId, attemptId, plan.id);
      await gate.ready;
      await change();
      gate.release();
      await expect(running).rejects.toMatchObject({ response: { code } });
      const s = await expectQuarantined(attemptId);
      expect(s.status).toBe('VERIFYING');
      expect(results(s)).toHaveLength(0);
      expect(s.events.map((e) => e.action)).toEqual([
        'RECOVERY_VERIFICATION_STARTED',
        'RECOVERY_VERIFICATION_REJECTED',
      ]);
    },
  );

  it('records exactly one result for overlapping verifications: the latest started wins', async () => {
    const { fake, verifier, attemptId, plan } = await executed();
    const gate = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const first = verifier.verify(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).resolves.toMatchObject({ result: 'VERIFIED_AWAITING_FINALIZATION' });
    gate.release();
    await expect(first).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_CONCURRENT' },
    });
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('VERIFYING');
    expect(results(s)).toHaveLength(1);
    expect(results(s)[0].details.sequence).toBe(2);
  });

  it('two independent database clients never both record a result for overlapping runs', async () => {
    const { fake, attemptId, plan } = await executed();
    const other = new PrismaClient();
    try {
      const otherDb = other as unknown as PrismaService;
      const otherOwnership = new PolicyTargetOwnershipService(otherDb);
      const otherLeases = new PolicyLeaseService(otherDb, otherOwnership);
      const client = fake.asClient();
      client.verifyManagementAuthentication = jest
        .fn()
        .mockResolvedValue(undefined);
      const health = new AdGuardHealthService(client);
      const adapter = new AdGuardPolicyAdapter(client);
      const otherVerifier = new PolicyRecoveryVerificationService(
        otherDb,
        otherLeases,
        otherOwnership,
        client,
        health,
        adapter,
        new PolicyRecoveryPreflightService(
          otherDb,
          otherLeases,
          otherOwnership,
          client,
          health,
          adapter,
        ),
      );
      const { verifier } = services(fake);
      const gate = pause((hook) => {
        fake.duringNextRulesRead = hook;
      });
      const first = verifier.verify(actor(), scopeId, attemptId, plan.id);
      await gate.ready;
      await otherVerifier.verify(actor(), scopeId, attemptId, plan.id);
      gate.release();
      await expect(first).rejects.toMatchObject({
        response: { code: 'RECOVERY_VERIFICATION_CONCURRENT' },
      });
      expect(results(await state(attemptId))).toHaveLength(1);
    } finally {
      await other.$disconnect();
    }
  });
});
