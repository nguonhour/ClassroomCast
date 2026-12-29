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
import { PolicyRecoveryFenceService } from '../../../src/modules/policy-enforcement/policy-recovery-fence.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { assignNetRole } from '../../fixtures/staff-role';

type Decision = 'KEEP' | 'REMOVE';
const BASELINE_RULES = ['@@||school.local^', '||preexisting-malware.test^'];

describe('Recovery execution (PostgreSQL, fake AdGuard)', () => {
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
        username: `execution-${randomUUID()}`,
        fullName: 'Operator',
        accountStatus: 'ACTIVE',
      },
    });
    const scope = await db.enforcementScope.create({
      data: {
        name: 'Execution scope',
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
        title: 'Execution test',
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
    fake.userRules.push('||example.test^', '||second.test^', '||admin.test^');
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
          action: { startsWith: 'RECOVERY_EXECUTION_' },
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

  it('removes only approved entries and keeps the target quarantined for verification', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    const before = await state(attemptId);
    const result = await executor.execute(actor(), scopeId, attemptId, plan.id);
    expect(result).toMatchObject({
      status: 'VERIFYING',
      result: 'EXECUTED_AWAITING_VERIFICATION',
      ruleRemovals: 1,
      serviceRemovals: 1,
    });
    // Baseline, KEEP and administrator entries remain; schedule preserved.
    expect(fake.userRules).toEqual([
      ...BASELINE_RULES,
      '||second.test^',
      '||admin.test^',
    ]);
    expect(fake.blockedServices).toEqual({
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    });
    expect(fake.setRulesCalls).toBe(1);
    expect(fake.updateServicesCalls).toBe(1);
    const after = await expectQuarantined(attemptId);
    expect(after.status).toBe('VERIFYING');
    expect(after.target.ownerToken).toBe(before.target.ownerToken);
    expect(after.operations).toBe(before.operations);
    expect(after.events.map((e) => e.action)).toEqual([
      'RECOVERY_EXECUTION_STARTED',
      'RECOVERY_EXECUTION_COMPLETED',
    ]);
    expect(after.events[1].details).toMatchObject({
      planId: plan.id,
      executionId: after.events[0].details.executionId,
      ruleRemovals: 1,
      serviceRemovals: 1,
    });
    const audit = JSON.stringify(after.events);
    expect(audit).not.toContain('test^');
    expect(audit).not.toContain(after.target.ownerToken);
  });

  it('executes a KEEP-only plan without writing and ignores an expired lease', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan({});
    await db.policyLease.update({
      where: { id: leaseId },
      data: { expiresAt: new Date(Date.now() - 3600000) },
    });
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).resolves.toMatchObject({ ruleRemovals: 0, serviceRemovals: 0 });
    expect(fake.setRulesCalls).toBe(0);
    expect(fake.updateServicesCalls).toBe(0);
    expect((await expectQuarantined(attemptId)).status).toBe('VERIFYING');
  });

  it('never executes a plan twice, after completion or concurrently', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    const gate = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const first = executor.execute(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_IN_PROGRESS_OR_DONE' },
    });
    gate.release();
    await first;
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_IN_PROGRESS_OR_DONE' },
    });
    expect(fake.setRulesCalls).toBe(1);
    const s = await state(attemptId);
    expect(s.events.map((e) => e.action)).toEqual([
      'RECOVERY_EXECUTION_STARTED',
      'RECOVERY_EXECUTION_REJECTED',
      'RECOVERY_EXECUTION_COMPLETED',
      'RECOVERY_EXECUTION_REJECTED',
    ]);
  });

  it('two independent database clients cannot both start the same plan', async () => {
    const { fake, attemptId, plan } = await readyPlan();
    const other = new PrismaClient();
    try {
      const otherOwnership = new PolicyTargetOwnershipService(
        other as unknown as PrismaService,
      );
      const client = fake.asClient();
      const otherExecutor = new PolicyRecoveryExecutionService(
        other as unknown as PrismaService,
        new PolicyLeaseService(
          other as unknown as PrismaService,
          otherOwnership,
        ),
        otherOwnership,
        client,
        new AdGuardHealthService(client),
        new AdGuardPolicyAdapter(client),
        new PolicyRecoveryPreflightService(
          other as unknown as PrismaService,
          new PolicyLeaseService(
            other as unknown as PrismaService,
            otherOwnership,
          ),
          otherOwnership,
          client,
          new AdGuardHealthService(client),
          new AdGuardPolicyAdapter(client),
        ),
      );
      client.verifyManagementAuthentication = jest
        .fn()
        .mockResolvedValue(undefined);
      const { executor } = services(fake);
      const results = await Promise.allSettled([
        executor.execute(actor(), scopeId, attemptId, plan.id),
        otherExecutor.execute(actor(), scopeId, attemptId, plan.id),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(fake.setRulesCalls).toBe(1);
      expect(
        (await state(attemptId)).events.filter(
          (e) => e.action === 'RECOVERY_EXECUTION_STARTED',
        ),
      ).toHaveLength(1);
    } finally {
      await other.$disconnect();
    }
  });

  it('blocks inspection, decisions and preflight while execution runs', async () => {
    const { fake, executor, inspector, decisions, preflight, attemptId, plan } =
      await readyPlan();
    const finding = await db.policyRecoveryFinding.findFirstOrThrow({
      where: { recoveryAttemptId: attemptId },
    });
    const gate = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const running = executor.execute(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await expect(
      inspector.inspect(actor(), scopeId, attemptId),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    await expect(
      decisions.record(actor(), scopeId, attemptId, finding.id, {
        inspectionRevision: 1,
        decision: 'KEEP',
        reason: 'late',
      }),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    await expect(
      preflight.preflight(actor(), scopeId, attemptId, 1),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    gate.release();
    await expect(running).resolves.toMatchObject({ status: 'VERIFYING' });
  });

  it('rejects stale ownership and stale plans before writing', async () => {
    const { fake, executor, preflight, attemptId, plan } = await readyPlan();
    const newer = await preflight.preflight(actor(), scopeId, attemptId, 1);
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: randomUUID() },
    });
    await expect(
      executor.execute(actor(), scopeId, attemptId, newer.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_PLAN_NOT_CURRENT' },
    });
    expect(fake.setRulesCalls).toBe(0);
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('AWAITING_OPERATOR_DECISIONS');
    expect(s.events.map((e) => [e.action, e.details.code])).toEqual([
      ['RECOVERY_EXECUTION_REJECTED', 'RECOVERY_PLAN_NOT_CURRENT'],
      ['RECOVERY_EXECUTION_REJECTED', 'RECOVERY_PLAN_NOT_CURRENT'],
    ]);
  });

  it('rejects non-NET users and revoked grants before starting', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    await expect(
      executor.execute(
        { id: userId, roles: ['TCH'] },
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
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({ response: { code: 'SCOPE_ACCESS_DENIED' } });
    expect(fake.setRulesCalls).toBe(0);
    expect((await state(attemptId)).status).toBe('AWAITING_OPERATOR_DECISIONS');
  });

  it('stops without writing when the grant is revoked or the owner changes during revalidation', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    const gate = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const running = executor.execute(actor(), scopeId, attemptId, plan.id);
    await gate.ready;
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: new Date(), revokedBy: userId },
    });
    gate.release();
    await expect(running).rejects.toMatchObject({
      response: { code: 'SCOPE_ACCESS_DENIED' },
    });
    expect(fake.setRulesCalls).toBe(0);
    let s = await expectQuarantined(attemptId);
    expect(s.status).toBe('INSPECTING');
    expect(s.events.at(-1)).toMatchObject({
      action: 'RECOVERY_EXECUTION_FAILED',
      outcome: 'FAILED',
      details: {
        code: 'SCOPE_ACCESS_DENIED',
        stage: 'REVALIDATION',
        adguardMayHaveChanged: false,
        reopenedForInspection: true,
      },
    });

    // A changed recovery owner: the failure is recorded, no state is changed.
    await db.userScopeGrant.updateMany({
      where: { userId, scopeId },
      data: { revokedAt: null, revokedBy: null },
    });
    const svc = services(fake);
    const second = await decideAndPlan(svc, attemptId, {
      '||example.test^': 'REMOVE',
      'example-service': 'REMOVE',
    });
    const gate2 = pause((hook) => {
      fake.duringNextRulesRead = hook;
    });
    const running2 = svc.executor.execute(
      actor(),
      scopeId,
      attemptId,
      second.id,
    );
    await gate2.ready;
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { ownerToken: randomUUID() },
    });
    gate2.release();
    await expect(running2).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_OWNER_LOST' },
    });
    expect(fake.setRulesCalls).toBe(0);
    s = await expectQuarantined(attemptId);
    expect(s.status).toBe('VERIFYING');
    expect(s.events.at(-1)?.details).toMatchObject({
      code: 'ADGUARD_TARGET_OWNER_LOST',
      reopenedForInspection: false,
    });
  });

  it('refuses to write when AdGuard changed after preflight, then recovers through a fresh cycle', async () => {
    const svc = await readyPlan();
    // A duplicate of an approved removal appears after preflight.
    svc.fake.userRules.push('||example.test^');
    await expect(
      svc.executor.execute(actor(), scopeId, svc.attemptId, svc.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_STATE_CHANGED' },
    });
    expect(svc.fake.setRulesCalls).toBe(0);
    expect((await expectQuarantined(svc.attemptId)).status).toBe('INSPECTING');
    // The failed plan is never executable again.
    await expect(
      svc.executor.execute(actor(), scopeId, svc.attemptId, svc.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
    });
    // Fresh inspection: the duplicate cannot be removed safely, so keep it.
    svc.fake.userRules = svc.fake.userRules.filter(
      (rule) => rule !== '||admin.test^',
    );
    const fresh = await decideAndPlan(svc, svc.attemptId, {
      'example-service': 'REMOVE',
    });
    expect(fresh.inspectionRevision).toBe(2);
    await svc.executor.execute(actor(), scopeId, svc.attemptId, fresh.id);
    expect(svc.fake.userRules.filter((r) => r === '||example.test^')).toEqual([
      '||example.test^',
      '||example.test^',
    ]);
    expect(svc.fake.blockedServices.ids).toEqual(['tiktok']);
  });

  it('stops after a failed rule write without retrying or touching services', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    const before = [...fake.userRules];
    fake.failNextSetRulesCount = 1;
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_WRITE_UNCERTAIN' },
    });
    expect(fake.userRules).toEqual(before);
    expect(fake.setRulesCalls).toBe(1);
    expect(fake.updateServicesCalls).toBe(0);
    const s = await expectQuarantined(attemptId);
    expect(s.status).toBe('INSPECTING');
    expect(s.events.at(-1)).toMatchObject({
      action: 'RECOVERY_EXECUTION_FAILED',
      outcome: 'UNRESOLVED',
      details: {
        code: 'RECOVERY_EXECUTION_WRITE_UNCERTAIN',
        stage: 'RULE_WRITE',
        adguardMayHaveChanged: true,
        rulesWritten: false,
      },
    });
    expect(JSON.stringify(s.events)).not.toContain('Simulated');
  });

  it('treats a timeout after AdGuard applied the rule write as uncertain', async () => {
    const svc = await readyPlan();
    // The write is sent by an earlier API process than the one fencing it.
    (svc.executor as unknown as { workerInstanceId: string }).workerInstanceId =
      'previous-api-process';
    svc.fake.afterNextSetRules = () =>
      Promise.reject(new AdGuardUnavailableError('timeout after apply'));
    await expect(
      svc.executor.execute(actor(), scopeId, svc.attemptId, svc.plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_WRITE_UNCERTAIN' },
    });
    // The write landed, but execution stopped and did not retry or continue.
    expect(svc.fake.userRules).not.toContain('||example.test^');
    expect(svc.fake.blockedServices.ids).toContain('example-service');
    expect(svc.fake.setRulesCalls).toBe(1);
    expect(svc.fake.updateServicesCalls).toBe(0);
    expect((await expectQuarantined(svc.attemptId)).status).toBe('INSPECTING');
    // H1: no fresh inspection until the uncertain write is fenced.
    await expect(
      svc.inspector.inspect(actor(), scopeId, svc.attemptId),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_WRITE_FENCE_REQUIRED' },
    });
    const failed = await db.auditEvent.findFirstOrThrow({
      where: {
        recoveryAttemptId: svc.attemptId,
        action: 'RECOVERY_EXECUTION_FAILED',
      },
    });
    await new PolicyRecoveryFenceService(
      prisma(),
      new PolicyLeaseService(prisma(), ownership),
      ownership,
    ).fence(actor(), scopeId, svc.attemptId, {
      executionId: (failed.recoveryDetails as { executionId: string })
        .executionId,
      previousWorkersStopped: true,
      adguardStoppedAndRestarted: true,
    });
    // After the fence, a fresh inspection observes what actually happened.
    const fresh = await svc.inspector.inspect(actor(), scopeId, svc.attemptId);
    expect(fresh.classification.missing.map((e) => e.value)).toContain(
      '||example.test^',
    );
  });

  it('records a partial execution when the blocked-service write fails', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    fake.beforeNextServicesUpdate = () =>
      Promise.reject(new AdGuardUnavailableError('down'));
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_WRITE_UNCERTAIN' },
    });
    expect(fake.userRules).not.toContain('||example.test^');
    expect(fake.blockedServices.ids).toContain('example-service');
    const s = await expectQuarantined(attemptId);
    expect(s.events.at(-1)?.details).toMatchObject({
      stage: 'SERVICE_WRITE',
      rulesWritten: true,
      adguardMayHaveChanged: true,
    });
  });

  it('fails before writing when AdGuard cannot be read', async () => {
    const { fake, executor, attemptId, plan } = await readyPlan();
    fake.unreachable = true;
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toMatchObject({
      response: { code: 'RECOVERY_EXECUTION_READ_FAILED' },
    });
    expect(fake.setRulesCalls).toBe(0);
    expect((await state(attemptId)).events.at(-1)?.details).toMatchObject({
      stage: 'REVALIDATION',
      adguardMayHaveChanged: false,
    });
  });

  it('rolls back the start when its transaction is interrupted', async () => {
    const { fake, attemptId, plan } = await readyPlan();
    let calls = 0;
    const wrapper = {
      $transaction: (
        callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        db.$transaction(async (tx) => {
          calls += 1;
          if (calls > 1) return callback(tx);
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
      policyRecoveryAttempt: db.policyRecoveryAttempt,
      auditEvent: db.auditEvent,
    } as unknown as PrismaService;
    const client = fake.asClient();
    client.verifyManagementAuthentication = jest
      .fn()
      .mockResolvedValue(undefined);
    const leases = new PolicyLeaseService(prisma(), ownership);
    const executor = new PolicyRecoveryExecutionService(
      wrapper,
      leases,
      ownership,
      client,
      new AdGuardHealthService(client),
      new AdGuardPolicyAdapter(client),
      new PolicyRecoveryPreflightService(
        prisma(),
        leases,
        ownership,
        client,
        new AdGuardHealthService(client),
        new AdGuardPolicyAdapter(client),
      ),
    );
    await expect(
      executor.execute(actor(), scopeId, attemptId, plan.id),
    ).rejects.toThrow('simulated interruption');
    const s = await state(attemptId);
    expect(s.status).toBe('AWAITING_OPERATOR_DECISIONS');
    expect(s.events.map((e) => e.action)).toEqual([
      'RECOVERY_EXECUTION_REJECTED',
    ]);
    expect(fake.setRulesCalls).toBe(0);
    // Nothing was claimed, so a normal execution can still run.
    await expect(
      services(fake).executor.execute(actor(), scopeId, attemptId, plan.id),
    ).resolves.toMatchObject({ status: 'VERIFYING' });
  });

  describe('process stops during execution', () => {
    /**
     * Runs execution in a child process whose AdGuard client stops at `stopAt`
     * and prints READY. The child's live read returns the plan's starting
     * state (passed in), so only the stop point differs between cases.
     */
    async function killDuring(
      stopAt: 'READ' | 'RULE_WRITE' | 'SERVICE_WRITE',
      attemptId: string,
      planId: string,
      live: unknown,
    ) {
      const script = `
        const { PrismaClient } = require('@prisma/client');
        const { PolicyTargetOwnershipService } = require('./src/modules/policy-enforcement/policy-target-ownership.service');
        const { PolicyLeaseService } = require('./src/modules/policy-enforcement/policy-lease.service');
        const { PolicyRecoveryPreflightService } = require('./src/modules/policy-enforcement/policy-recovery-preflight.service');
        const { PolicyRecoveryExecutionService } = require('./src/modules/policy-enforcement/policy-recovery-execution.service');
        const stopAt = process.env.TEST_STOP_AT;
        const hang = () => { process.stdout.write('READY\\n'); return new Promise(() => {}); };
        const live = JSON.parse(process.env.TEST_LIVE);
        const db = new PrismaClient();
        const ownership = new PolicyTargetOwnershipService(db);
        const leases = new PolicyLeaseService(db, ownership);
        const client = {
          verifyManagementAuthentication: async () => {},
          setFilteringRules: async () => (stopAt === 'RULE_WRITE' ? hang() : undefined),
          updateBlockedServices: async () => (stopAt === 'SERVICE_WRITE' ? hang() : undefined),
        };
        const health = { check: async () => ({ status: 'up' }) };
        const adapter = { readBaseline: async () => (stopAt === 'READ' ? hang() : { ...live, observedAt: new Date().toISOString() }) };
        const preflight = new PolicyRecoveryPreflightService(db, leases, ownership, client, health, adapter);
        const executor = new PolicyRecoveryExecutionService(db, leases, ownership, client, health, adapter, preflight);
        executor.execute({ id: process.env.TEST_USER, roles: ['NET'] }, process.env.TEST_SCOPE, process.env.TEST_ATTEMPT, process.env.TEST_PLAN)
          .catch(() => process.exit(1));
      `;
      const child = spawn(
        process.execPath,
        ['-r', 'ts-node/register', '-e', script],
        {
          env: {
            ...process.env,
            TEST_STOP_AT: stopAt,
            TEST_LIVE: JSON.stringify(live),
            TEST_USER: userId,
            TEST_SCOPE: scopeId,
            TEST_ATTEMPT: attemptId,
            TEST_PLAN: planId,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      try {
        await new Promise<void>((resolve, reject) => {
          child.stdout.once('data', () => resolve());
          child.once('error', reject);
          child.once('exit', (code) =>
            reject(new Error(`Child exited before stopping: ${code}`)),
          );
        });
        const exited = new Promise<void>((resolve) =>
          child.once('exit', () => resolve()),
        );
        child.kill('SIGKILL');
        await exited;
      } finally {
        if (child.exitCode === null && child.signalCode === null)
          child.kill('SIGKILL');
      }
    }

    it.each([
      ['before the first removal', 'READ'],
      ['after AdGuard received a removal request', 'RULE_WRITE'],
      ['between the rule and blocked-service removals', 'SERVICE_WRITE'],
    ] as const)(
      'stays quarantined and blocked when stopped %s',
      async (_label, stopAt) => {
        const svc = await readyPlan();
        const live = await new AdGuardPolicyAdapter(svc.client).readBaseline(
          'test',
        );
        await killDuring(stopAt, svc.attemptId, svc.plan.id, live);
        const s = await expectQuarantined(svc.attemptId);
        // Only the durable start exists; nothing resumes or reopens it.
        expect(s.status).toBe('VERIFYING');
        expect(s.events.map((e) => e.action)).toEqual([
          'RECOVERY_EXECUTION_STARTED',
        ]);
        await expect(
          svc.executor.execute(actor(), scopeId, svc.attemptId, svc.plan.id),
        ).rejects.toMatchObject({
          response: { code: 'RECOVERY_EXECUTION_IN_PROGRESS_OR_DONE' },
        });
        await expect(
          svc.inspector.inspect(actor(), scopeId, svc.attemptId),
        ).rejects.toMatchObject({
          response: { code: 'RECOVERY_ATTEMPT_NOT_ELIGIBLE' },
        });
        expect(svc.fake.setRulesCalls).toBe(0);
      },
      60000,
    );
  });
});
