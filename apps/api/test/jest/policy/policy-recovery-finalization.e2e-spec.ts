import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { PrismaClient, type Prisma } from '@prisma/client';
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
import { PolicyRecoveryFinalizationService } from '../../../src/modules/policy-enforcement/policy-recovery-finalization.service';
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

describe('Recovery finalization (PostgreSQL, fake AdGuard)', () => {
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
        username: `finalization-${randomUUID()}`,
        fullName: 'Operator',
        accountStatus: 'ACTIVE',
      },
    });
    const scope = await db.enforcementScope.create({
      data: {
        name: 'Finalization scope',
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
        title: 'Finalization test',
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
    const verifier = new PolicyRecoveryVerificationService(
      prisma(),
      leases,
      ownership,
      client,
      health,
      adapter,
      preflight,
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
      verifier,
      finalizer: new PolicyRecoveryFinalizationService(
        prisma(),
        leases,
        ownership,
        verifier,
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
      db.policyTargetOwnership.findUnique({
        where: { targetKey: ADGUARD_MVP_TARGET },
      }),
      db.policyLease.findUniqueOrThrow({ where: { id: leaseId } }),
      db.auditEvent.findMany({
        where: {
          recoveryAttemptId: attemptId,
          action: { startsWith: 'RECOVERY_FINALIZATION_' },
        },
        orderBy: { occurredAt: 'asc' },
      }),
      db.policyOperation.count({ where: { policyLeaseId: leaseId } }),
    ]);
    return {
      status: attempt.status,
      completedAt: attempt.completedAt,
      summary: attempt.verificationSummary as Record<string, unknown> | null,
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

  /** The attempt is VERIFYING and its latest verification passed. */
  async function verified(...args: Parameters<typeof readyPlan>) {
    const ready = await executed(...args);
    await ready.verifier.verify(
      actor(),
      scopeId,
      ready.attemptId,
      ready.plan.id,
    );
    return ready;
  }

  /** Nothing finalized, nothing released; only rejections may be recorded. */
  async function expectNotFinalized(
    attemptId: string,
    status: string = 'VERIFYING',
  ) {
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe(status);
    expect(s.summary).toBeNull();
    expect(
      s.events.filter(
        (e) =>
          e.action === 'RECOVERY_FINALIZATION_STARTED' ||
          e.action === 'RECOVERY_FINALIZATION_COMPLETED',
      ),
    ).toHaveLength(0);
    return s;
  }

  function sharedClientServices(other: PrismaClient, fake: FakeAdGuardServer) {
    const otherDb = other as unknown as PrismaService;
    const otherOwnership = new PolicyTargetOwnershipService(otherDb);
    const leases = new PolicyLeaseService(otherDb, otherOwnership);
    const client = fake.asClient();
    client.verifyManagementAuthentication = jest
      .fn()
      .mockResolvedValue(undefined);
    const health = new AdGuardHealthService(client);
    const adapter = new AdGuardPolicyAdapter(client);
    const preflight = new PolicyRecoveryPreflightService(
      otherDb,
      leases,
      otherOwnership,
      client,
      health,
      adapter,
    );
    return new PolicyRecoveryFinalizationService(
      otherDb,
      leases,
      otherOwnership,
      new PolicyRecoveryVerificationService(
        otherDb,
        leases,
        otherOwnership,
        client,
        health,
        adapter,
        preflight,
      ),
    );
  }

  it('restores the lease, completes the attempt and releases the target in one commit', async () => {
    const { fake, finalizer, attemptId, plan, writesAfterExecution } =
      await verified();
    const before = await state(attemptId);
    const result = await finalizer.finalize(
      actor(),
      scopeId,
      attemptId,
      plan.id,
    );
    expect(result).toMatchObject({
      attemptId,
      planId: plan.id,
      leaseId,
      status: 'COMPLETED',
      leaseState: 'RESTORED',
      ownershipReleased: true,
    });
    expect(writes(fake)).toBe(writesAfterExecution);
    expect(fake.userRules).toEqual(EXECUTED_RULES);
    const after = await state(attemptId);
    expect(after.status).toBe('COMPLETED');
    expect(after.completedAt).not.toBeNull();
    expect(after.leaseState).toBe('RESTORED');
    expect(after.target).toBeNull();
    expect(after.operations).toBe(before.operations);
    expect(after.events.map((e) => e.action)).toEqual([
      'RECOVERY_FINALIZATION_STARTED',
      'RECOVERY_FINALIZATION_COMPLETED',
    ]);
    const verification = await db.auditEvent.findFirstOrThrow({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_VERIFICATION_PASSED',
      },
    });
    const passed = verification.recoveryDetails as Record<string, unknown>;
    expect(after.events[1].details).toMatchObject({
      schemaVersion: 1,
      finalizationId: result.finalizationId,
      planId: plan.id,
      executionId: passed.executionId,
      verificationId: passed.verificationId,
      verificationSequence: 1,
      inspectionRevision: 1,
      leaseState: 'RESTORED',
      attemptStatus: 'COMPLETED',
      ownershipReleased: true,
    });
    expect(after.summary).toMatchObject({
      schemaVersion: 1,
      result: 'RESTORED_AND_RELEASED',
      finalizationId: result.finalizationId,
      verificationId: passed.verificationId,
    });
    expect(after.summary?.observedDigest).toBe(after.summary?.expectedDigest);
    const audit = JSON.stringify([after.events, after.summary]);
    expect(audit).not.toContain('test^');
    expect(audit).not.toContain(before.target?.ownerToken);
    // The target is available again to a normal owner.
    const owner = await ownership.acquire();
    await ownership.release(owner);
  });

  it('refuses a repeated finalization without changing anything', async () => {
    const { finalizer, verifier, attemptId, plan } = await verified();
    await finalizer.finalize(actor(), scopeId, attemptId, plan.id);
    const once = await state(attemptId);
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ALREADY_FINALIZED' },
    });
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({ status: 409 });
    const twice = await state(attemptId);
    expect(twice.status).toBe('COMPLETED');
    expect(twice.completedAt).toEqual(once.completedAt);
    expect(twice.target).toBeNull();
    expect(
      twice.events.filter(
        (e) => e.action === 'RECOVERY_FINALIZATION_COMPLETED',
      ),
    ).toHaveLength(1);
    expect(twice.events.at(-1)).toMatchObject({
      action: 'RECOVERY_FINALIZATION_REJECTED',
      details: { code: 'RECOVERY_ALREADY_FINALIZED' },
    });
  });

  it('requires a verification: an executed but unverified plan is refused', async () => {
    const { finalizer, attemptId, plan } = await executed();
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_REQUIRED' },
    });
    await expectNotFinalized(attemptId);
  });

  it('refuses when an older verification passed but a newer one failed', async () => {
    const { fake, finalizer, verifier, attemptId, plan } = await verified();
    fake.userRules.push('||late-admin.test^');
    await expect(
      verifier.verify(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_MISMATCH' },
    });
    fake.userRules.pop();
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    await expectNotFinalized(attemptId, 'INSPECTING');
  });

  it('refuses when a newer verification started but has no result', async () => {
    const { finalizer, verifier, attemptId, plan } = await verified();
    // What a crashed verification leaves behind: a start with no result.
    await (
      verifier as unknown as { start: (...args: unknown[]) => Promise<unknown> }
    ).start(actor(), scopeId, attemptId, plan.id);
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_REQUIRED' },
    });
    await expectNotFinalized(attemptId);
  });

  it('refuses when the newest verification was rejected before recording a result', async () => {
    const { fake, finalizer, verifier, attemptId, plan } = await verified();
    const gate = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const running = verifier.verify(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    gate.release();
    await expect(running).rejects.toMatchObject({
      response: { code: 'SCOPE_ACCESS_DENIED' },
    });
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: null, revokedBy: null },
    });
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_REQUIRED' },
    });
    await expectNotFinalized(attemptId);
  });

  it('refuses a verification or execution that belongs to an older plan', async () => {
    const r = await verified();
    r.fake.userRules.push('||late-admin.test^');
    await expect(
      r.verifier.verify(actor(), scopeId, r.attemptId, r.plan.id),
    ).rejects.toMatchObject({ status: 409 });
    const next = await decideAndPlan(r, r.attemptId, {});
    await r.executor.execute(actor(), scopeId, r.attemptId, next.id);
    // Newest verification belongs to the first plan.
    await expect(
      r.finalizer.finalize(actor(), scopeId, r.attemptId, next.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_REQUIRED' },
    });
    // The first plan's execution is no longer the latest.
    await expect(
      r.finalizer.finalize(actor(), scopeId, r.attemptId, r.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    await expectNotFinalized(r.attemptId);
    await r.verifier.verify(actor(), scopeId, r.attemptId, next.id);
    await expect(
      r.finalizer.finalize(actor(), scopeId, r.attemptId, next.id),
    ).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  it('refuses an interrupted or failed execution', async () => {
    const r = await readyPlan();
    await (
      r.executor as unknown as {
        start: (...args: unknown[]) => Promise<unknown>;
      }
    ).start(actor(), scopeId, r.attemptId, r.plan.id);
    await expect(
      r.finalizer.finalize(actor(), scopeId, r.attemptId, r.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_NOT_COMPLETED' },
    });
    await expectNotFinalized(r.attemptId);
  });

  it('refuses after a failed execution', async () => {
    const { fake, executor, finalizer, attemptId, plan } = await readyPlan();
    fake.failNextSetRulesCount = 1;
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    await expectNotFinalized(attemptId, 'INSPECTING');
  });

  it('refuses a stale owner token and a changed ownership association', async () => {
    const { finalizer, attemptId, plan } = await verified();
    const original = (await state(attemptId)).target!.ownerToken;
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: randomUUID() },
    });
    // The plan is bound to the previous owner token's digest.
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    await expectNotFinalized(attemptId);
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: original, recoveryAttemptId: null },
    });
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
    });
    const s = await state(attemptId);
    expect(s.target).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: null,
    });
    expect(s.status).toBe('VERIFYING');
    expect(s.leaseState).toBe('UNRESOLVED');
  });

  it('refuses non-NET users, a revoked grant and the wrong scope', async () => {
    const { finalizer, attemptId, plan } = await verified();
    await expect(
      finalizer.finalize(
        { id: userId, roles: ['TEACHER'] },
        scopeId,
        attemptId,
        plan.id,
      ),
    ).rejects.toMatchObject({ response: { code: 'ACCESS_DENIED' } });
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
      finalizer.finalize(actor(), other.id, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({ response: { code: 'SCOPE_ACCESS_DENIED' } });
    await expectNotFinalized(attemptId);
  });

  it('refuses when the lease is no longer unresolved or another lease is active', async () => {
    const { finalizer, attemptId, plan } = await verified();
    const lease = await db.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    const second = await db.policyLease.create({
      data: {
        classroomSessionId: lease.classroomSessionId,
        scopeId,
        policyVersionId: lease.policyVersionId,
        leaseState: 'UNRESOLVED',
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_LEASE_REVIEW_REQUIRED' },
    });
    await db.policyLease.delete({ where: { id: second.id } });
    await db.policyLease.update({
      where: { id: leaseId },
      data: { leaseState: 'DEGRADED' },
    });
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_LEASE_NOT_ELIGIBLE' },
    });
    const s = await state(attemptId);
    expect(s.target).toMatchObject({ recoveryAttemptId: attemptId });
    expect(s.status).toBe('VERIFYING');
    expect(s.leaseState).toBe('DEGRADED');
  });

  it.each([
    [
      'authentication failure',
      'RECOVERY_FINALIZATION_AUTH_FAILED',
      503,
      (r: Awaited<ReturnType<typeof verified>>) => {
        r.client.verifyManagementAuthentication = jest
          .fn()
          .mockRejectedValue(new Error('401'));
      },
    ],
    [
      'an unhealthy AdGuard',
      'RECOVERY_FINALIZATION_UNHEALTHY',
      503,
      (r: Awaited<ReturnType<typeof verified>>) => {
        r.fake.protectionEnabled = false;
      },
    ],
    [
      'an unreachable AdGuard',
      'RECOVERY_FINALIZATION_UNHEALTHY',
      503,
      (r: Awaited<ReturnType<typeof verified>>) => {
        r.fake.unreachable = true;
      },
    ],
    [
      'a read timeout',
      'RECOVERY_FINALIZATION_READ_FAILED',
      503,
      (r: Awaited<ReturnType<typeof verified>>) => {
        r.client.getBlockedServices = jest
          .fn()
          .mockRejectedValue(new AdGuardUnavailableError('Request timed out'));
      },
    ],
    [
      'a configuration change after verification',
      'RECOVERY_FINALIZATION_MISMATCH',
      409,
      (r: Awaited<ReturnType<typeof verified>>) => {
        r.fake.blockedServices.schedule = { time_zone: 'UTC' };
      },
    ],
  ])(
    'does not finalize on %s and reopens for a fresh cycle',
    async (_name, code, status, breakIt) => {
      const r = await verified();
      breakIt(r);
      await expect(
        r.finalizer.finalize(actor(), scopeId, r.attemptId, r.plan.id),
      ).rejects.toMatchObject({ status, response: { code } });
      expect(writes(r.fake)).toBe(r.writesAfterExecution);
      const s = await expectNotFinalized(r.attemptId, 'INSPECTING');
      expect(s.events).toHaveLength(1);
      expect(s.events[0]).toMatchObject({
        action: 'RECOVERY_FINALIZATION_FAILED',
        outcome: 'FAILED',
        details: { code, reopenedForInspection: true },
      });
      for (const text of readableText(s.events)) {
        expect(text).not.toMatch(/timed out|401|unreachable|test\^/i);
      }
    },
  );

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
    [
      'the lease changes',
      'RECOVERY_LEASE_NOT_ELIGIBLE',
      () =>
        db.policyLease.update({
          where: { id: leaseId },
          data: { leaseState: 'DEGRADED' },
        }),
    ],
  ])(
    'does not release when %s during the AdGuard read',
    async (_name, code, change) => {
      const { fake, finalizer, attemptId, plan } = await verified();
      const gate = pause((hook) => {
        fake.duringNextRulesRead = hook;
      });
      const running = finalizer.finalize(actor(), scopeId, attemptId, plan.id);
      await gate.ready;
      await change();
      gate.release();
      await expect(running).rejects.toMatchObject({ response: { code } });
      const s = await state(attemptId);
      expect(s.target).not.toBeNull();
      expect(s.status).toBe('VERIFYING');
      expect(s.summary).toBeNull();
      expect(s.events.map((e) => e.action)).toEqual([
        'RECOVERY_FINALIZATION_REJECTED',
      ]);
    },
  );

  it('does not release when a newer verification starts during the AdGuard read', async () => {
    const { fake, finalizer, verifier, attemptId, plan } = await verified();
    const gate = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const running = finalizer.finalize(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await verifier.verify(actor(), scopeId, attemptId, plan.id);
    gate.release();
    await expect(running).rejects.toMatchObject({
      response: { code: 'RECOVERY_VERIFICATION_REQUIRED' },
    });
    await expectNotFinalized(attemptId);
    // The newer passing verification now authorizes finalization.
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  it('finalizes exactly once under concurrent requests, including from two database clients', async () => {
    const { fake, finalizer, attemptId, plan } = await verified();
    const other = new PrismaClient();
    try {
      const otherFinalizer = sharedClientServices(other, fake);
      const settled = await Promise.allSettled([
        finalizer.finalize(actor(), scopeId, attemptId, plan.id),
        otherFinalizer.finalize(actor(), scopeId, attemptId, plan.id),
        finalizer.finalize(actor(), scopeId, attemptId, plan.id),
      ]);
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of settled)
        if (r.status === 'rejected')
          expect(r.reason).toMatchObject({
            response: { code: 'RECOVERY_ALREADY_FINALIZED' },
          });
      const s = await state(attemptId);
      expect(s.status).toBe('COMPLETED');
      expect(s.target).toBeNull();
      expect(
        s.events.filter((e) => e.action === 'RECOVERY_FINALIZATION_COMPLETED'),
      ).toHaveLength(1);
      expect(
        s.events.filter((e) => e.action === 'RECOVERY_FINALIZATION_STARTED'),
      ).toHaveLength(1);
    } finally {
      await other.$disconnect();
    }
  });

  it('releases recovery ownership only for the exact token and attempt', async () => {
    const { attemptId } = await verified();
    const token = (await state(attemptId)).target!.ownerToken;
    for (const [owner, attempt] of [
      ['wrong-token', attemptId],
      [token, randomUUID()],
    ])
      await expect(
        db.$transaction((tx) => ownership.releaseRecovery(tx, owner, attempt)),
      ).rejects.toMatchObject({
        response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
      });
    // The ordinary ACTIVE release cannot release a recovery-held target.
    await expect(ownership.release(token)).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
    });
    await expectNotFinalized(attemptId);
  });

  it('rolls back every finalization write when the transaction fails', async () => {
    const { fake, finalizer, attemptId, plan } = await verified();
    const wrapper = {
      $transaction: (
        callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        db.$transaction((tx) =>
          callback(
            new Proxy(tx, {
              get(target, property) {
                if (property !== 'auditEvent')
                  return Reflect.get(target, property) as unknown;
                return new Proxy(target.auditEvent, {
                  get(delegate, key) {
                    if (key !== 'create')
                      return Reflect.get(delegate, key) as unknown;
                    return async (args: Prisma.AuditEventCreateArgs) => {
                      const created = await delegate.create(args);
                      if (
                        args.data.action === 'RECOVERY_FINALIZATION_COMPLETED'
                      )
                        throw new Error('simulated failure before commit');
                      return created;
                    };
                  },
                });
              },
            }),
          ),
        ),
      policyRecoveryAttempt: db.policyRecoveryAttempt,
      auditEvent: db.auditEvent,
    } as unknown as PrismaService;
    const svc = services(fake);
    const failing = new PolicyRecoveryFinalizationService(
      wrapper,
      new PolicyLeaseService(prisma(), ownership),
      ownership,
      svc.verifier,
    );
    await expect(
      failing.finalize(actor(), scopeId, attemptId, plan.id),
    ).rejects.toThrow('simulated failure before commit');
    // Lease, attempt, ownership and the started event all rolled back.
    const s = await expectNotFinalized(attemptId);
    expect(s.events.map((e) => e.action)).toEqual([
      'RECOVERY_FINALIZATION_REJECTED',
    ]);
    expect(s.events[0].details.code).toBe('UNEXPECTED_ERROR');
    // A later request does not assume success and can finalize normally.
    await expect(
      finalizer.finalize(actor(), scopeId, attemptId, plan.id),
    ).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  it('leaves no partial finalization when the process is killed before commit', async () => {
    const r = await verified();
    const live = await new AdGuardPolicyAdapter(r.client).readBaseline('test');
    // Hold the lease row so the child's finalization transaction blocks on
    // its lease update, after recording the start and before committing.
    let release!: () => void;
    let locked!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const blocker = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM policy_leases WHERE id = ${leaseId}::uuid FOR UPDATE`;
        locked();
        await held;
      },
      { timeout: 60000, maxWait: 10000 },
    );
    await isLocked;
    const script = `
      const { PrismaClient } = require('@prisma/client');
      const { PolicyTargetOwnershipService } = require('./src/modules/policy-enforcement/policy-target-ownership.service');
      const { PolicyLeaseService } = require('./src/modules/policy-enforcement/policy-lease.service');
      const { PolicyRecoveryPreflightService } = require('./src/modules/policy-enforcement/policy-recovery-preflight.service');
      const { PolicyRecoveryVerificationService } = require('./src/modules/policy-enforcement/policy-recovery-verification.service');
      const { PolicyRecoveryFinalizationService } = require('./src/modules/policy-enforcement/policy-recovery-finalization.service');
      const live = JSON.parse(process.env.TEST_LIVE);
      const db = new PrismaClient();
      const ownership = new PolicyTargetOwnershipService(db);
      const leases = new PolicyLeaseService(db, ownership);
      const client = { verifyManagementAuthentication: async () => {} };
      const health = { check: async () => ({ status: 'up' }) };
      const adapter = { readBaseline: async () => ({ ...live, observedAt: new Date().toISOString() }) };
      const preflight = new PolicyRecoveryPreflightService(db, leases, ownership, client, health, adapter);
      const verification = new PolicyRecoveryVerificationService(db, leases, ownership, client, health, adapter, preflight);
      new PolicyRecoveryFinalizationService(db, leases, ownership, verification)
        .finalize({ id: process.env.TEST_USER, roles: ['NET'] }, process.env.TEST_SCOPE, process.env.TEST_ATTEMPT, process.env.TEST_PLAN)
        .then(() => process.exit(0), () => process.exit(1));
    `;
    const child = spawn(
      process.execPath,
      ['-r', 'ts-node/register', '-e', script],
      {
        env: {
          ...process.env,
          TEST_LIVE: JSON.stringify(live),
          TEST_USER: userId,
          TEST_SCOPE: scopeId,
          TEST_ATTEMPT: r.attemptId,
          TEST_PLAN: r.plan.id,
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    const waitingUpdates = async () =>
      (
        await db.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE wait_event_type = 'Lock'
            AND query ILIKE 'UPDATE%policy_leases%'
            AND position(current_schema() in query) > 0
        `
      )[0].n;
    try {
      const deadline = Date.now() + 45000;
      while ((await waitingUpdates()) === 0) {
        if (child.exitCode !== null)
          throw new Error(`Child exited early: ${child.exitCode}`);
        if (Date.now() > deadline) throw new Error('Child never blocked');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const exited = new Promise<void>((resolve) =>
        child.once('exit', () => resolve()),
      );
      child.kill('SIGKILL');
      await exited;
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
      release();
      await blocker;
    }
    // The killed connection's transaction can never commit.
    const deadline = Date.now() + 15000;
    while ((await waitingUpdates()) > 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 100));
    const s = await expectNotFinalized(r.attemptId);
    expect(s.events).toHaveLength(0);
    // A later request does not assume finalization succeeded.
    await expect(
      r.finalizer.finalize(actor(), scopeId, r.attemptId, r.plan.id),
    ).resolves.toMatchObject({ status: 'COMPLETED' });
  }, 90000);
});
