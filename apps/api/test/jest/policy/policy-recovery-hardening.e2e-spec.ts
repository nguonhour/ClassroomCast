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
import { PolicyRecoveryFinalizationService } from '../../../src/modules/policy-enforcement/policy-recovery-finalization.service';
import { PolicyRecoveryFenceService } from '../../../src/modules/policy-enforcement/policy-recovery-fence.service';
import { PolicyRecoverySupersessionService } from '../../../src/modules/policy-enforcement/policy-recovery-supersession.service';
import { PolicyOperationService } from '../../../src/modules/policy-enforcement/policy-operation.service';
import type { PolicyReconciliationService } from '../../../src/modules/policy-enforcement/policy-reconciliation.service';
import type { DnsVerificationService } from '../../../src/adapters/adguard/dns-verification.service';
import type { ConfigService } from '@nestjs/config';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { assignNetRole } from '../../fixtures/staff-role';

type Decision = 'KEEP' | 'REMOVE';

describe('Recovery safety hardening (PostgreSQL, fake AdGuard)', () => {
  let schema: IsolatedPolicySchema;
  let db: PrismaClient;
  let ownership: PolicyTargetOwnershipService;
  let userId: string;
  let scopeId: string;
  let leaseId: string;
  let netRoleId: string;
  const actor = () => ({ id: userId, roles: ['NET' as const] });
  const prisma = () => db as unknown as PrismaService;

  beforeEach(async () => {
    schema = new IsolatedPolicySchema();
    await schema.create();
    db = new PrismaClient();
    ownership = new PolicyTargetOwnershipService(prisma());
    const user = await db.user.create({
      data: {
        username: `hardening-${randomUUID()}`,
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
    netRoleId = await assignNetRole(db, userId);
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
      fencer: new PolicyRecoveryFenceService(prisma(), leases, ownership),
      superseder: new PolicyRecoverySupersessionService(
        prisma(),
        leases,
        ownership,
      ),
      recovery: new PolicyRecoveryService(prisma(), leases, ownership),
      status: new PolicyOperationService(
        prisma(),
        {} as ConfigService,
        adapter,
        {} as DnsVerificationService,
        leases,
        {} as PolicyReconciliationService,
        ownership,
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
          action: { startsWith: 'RECOVERY_' },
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

  type ExecutorInternals = {
    workerInstanceId: string;
    start(
      actor: ReturnType<typeof actorFn>,
      scopeId: string,
      attemptId: string,
      planId: string,
    ): Promise<unknown>;
    run(
      actor: ReturnType<typeof actorFn>,
      scopeId: string,
      attemptId: string,
      started: unknown,
    ): Promise<unknown>;
  };
  const actorFn = () => actor();
  const internals = (executor: PolicyRecoveryExecutionService) =>
    executor as unknown as ExecutorInternals;
  const noNet = () =>
    ({ id: userId, roles: [] as string[] }) as unknown as ReturnType<
      typeof actor
    >;
  const ATTESTED = {
    previousWorkersStopped: true,
    adguardStoppedAndRestarted: true,
  } as const;
  const code = (value: string) => ({ response: { code: value } });

  async function failedExecutionId(attemptId: string): Promise<string> {
    const failed = await db.auditEvent.findFirstOrThrow({
      where: {
        recoveryAttemptId: attemptId,
        action: 'RECOVERY_EXECUTION_FAILED',
      },
      orderBy: { occurredAt: 'desc' },
    });
    return (failed.recoveryDetails as { executionId: string }).executionId;
  }

  /** An uncertain rule write from an earlier API process; attempt INSPECTING. */
  async function uncertain() {
    const ready = await readyPlan();
    internals(ready.executor).workerInstanceId = 'previous-api-process';
    ready.fake.afterNextSetRules = () =>
      Promise.reject(new AdGuardUnavailableError('timeout after apply'));
    await expect(
      ready.executor.execute(actor(), scopeId, ready.attemptId, ready.plan.id),
    ).rejects.toMatchObject(code('RECOVERY_EXECUTION_WRITE_UNCERTAIN'));
    return { ...ready, executionId: await failedExecutionId(ready.attemptId) };
  }

  /** An execution started by an earlier API process that never finished. */
  async function interrupted() {
    const ready = await readyPlan();
    const executor = internals(ready.executor);
    executor.workerInstanceId = 'previous-api-process';
    const started = await executor.start(
      actor(),
      scopeId,
      ready.attemptId,
      ready.plan.id,
    );
    expect((await state(ready.attemptId)).status).toBe('VERIFYING');
    return { ...ready, started };
  }

  async function finishCycle(
    svc: ReturnType<typeof services> & { fake: FakeAdGuardServer },
    attemptId: string,
  ) {
    const plan = await decideAndPlan(svc, attemptId, {
      '||example.test^': 'REMOVE',
      '||second.test^': 'KEEP',
      'example-service': 'REMOVE',
    });
    await svc.executor.execute(actor(), scopeId, attemptId, plan.id);
    await svc.verifier.verify(actor(), scopeId, attemptId, plan.id);
    return svc.finalizer.finalize(actor(), scopeId, attemptId, plan.id);
  }

  describe('H1: fencing uncertain writes', () => {
    it('blocks a new cycle when a write lands after the client timed out, until fenced', async () => {
      const ready = await readyPlan();
      internals(ready.executor).workerInstanceId = 'previous-api-process';
      let deliver!: () => void;
      ready.fake.deferNextSetRules = new Promise<void>((resolve) => {
        deliver = resolve;
      });
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toMatchObject(code('RECOVERY_EXECUTION_WRITE_UNCERTAIN'));
      // The client gave up; AdGuard has not applied the write yet.
      expect(ready.fake.userRules).toContain('||example.test^');
      expect(ready.fake.updateServicesCalls).toBe(0);
      const s = await expectQuarantined(ready.attemptId);
      expect(s.status).toBe('INSPECTING');
      expect(s.events.at(-1)).toMatchObject({
        action: 'RECOVERY_EXECUTION_FAILED',
        details: { stage: 'RULE_WRITE', adguardMayHaveChanged: true },
      });
      // A timeout is not proof: no inspection, and the old plan is dead.
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_REQUIRED'));
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toMatchObject({
        response: { code: expect.any(String) as unknown },
      });
      expect(ready.fake.setRulesCalls).toBe(1);
      // The delayed request now lands, after the API recorded the failure.
      deliver();
      await ready.fake.deferredRulesApplied;
      expect(ready.fake.userRules).not.toContain('||example.test^');
      // Still blocked: nothing automatic, no retry.
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_REQUIRED'));
      expect(ready.fake.setRulesCalls).toBe(1);
      const fenced = await ready.fencer.fence(
        actor(),
        scopeId,
        ready.attemptId,
        {
          executionId: await failedExecutionId(ready.attemptId),
          ...ATTESTED,
        },
      );
      expect(fenced).toMatchObject({ status: 'INSPECTING' });
      // The fresh inspection observes the late write, then a full cycle completes.
      const fresh = await ready.inspector.inspect(
        actor(),
        scopeId,
        ready.attemptId,
      );
      expect(fresh.inspectionRevision).toBeGreaterThan(
        fenced.inspectionRevisionAtFence,
      );
      expect(fresh.classification.missing.map((e) => e.value)).toContain(
        '||example.test^',
      );
      const result = await finishCycle(ready, ready.attemptId);
      expect(result).toBeDefined();
      const done = await state(ready.attemptId);
      expect(done.status).toBe('COMPLETED');
      expect(done.target).toBeNull();
      expect(done.leaseState).toBe('RESTORED');
      expect(done.events.map((e) => e.action)).toContain(
        'RECOVERY_WRITE_FENCE_ATTESTED',
      );
    });

    it('a plan made before the fence cannot be executed after it', async () => {
      const ready = await uncertain();
      await ready.fencer.fence(actor(), scopeId, ready.attemptId, {
        executionId: ready.executionId,
        ...ATTESTED,
      });
      const writesBefore = writes(ready.fake);
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toBeDefined();
      expect(writes(ready.fake)).toBe(writesBefore);
    });

    it('requires a fence again after each uncertain write', async () => {
      const ready = await uncertain();
      await ready.fencer.fence(actor(), scopeId, ready.attemptId, {
        executionId: ready.executionId,
        ...ATTESTED,
      });
      const plan = await decideAndPlan(ready, ready.attemptId, {
        '||second.test^': 'KEEP',
        'example-service': 'REMOVE',
      });
      ready.fake.beforeNextServicesUpdate = () =>
        Promise.reject(new AdGuardUnavailableError('down'));
      await expect(
        ready.executor.execute(actor(), scopeId, ready.attemptId, plan.id),
      ).rejects.toMatchObject(code('RECOVERY_EXECUTION_WRITE_UNCERTAIN'));
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_REQUIRED'));
      // The earlier fence does not cover the new execution.
      await expect(
        ready.fencer.fence(actor(), scopeId, ready.attemptId, {
          executionId: ready.executionId,
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_EXECUTION_MISMATCH'));
    });

    it('rejects missing or incomplete attestations and records the rejection', async () => {
      const ready = await uncertain();
      for (const input of [
        { previousWorkersStopped: true },
        { adguardStoppedAndRestarted: true },
        { previousWorkersStopped: false, adguardStoppedAndRestarted: true },
        {},
      ])
        await expect(
          ready.fencer.fence(actor(), scopeId, ready.attemptId, {
            executionId: ready.executionId,
            ...input,
          } as never),
        ).rejects.toMatchObject(code('RECOVERY_ATTESTATIONS_REQUIRED'));
      const rejections = await db.auditEvent.count({
        where: {
          recoveryAttemptId: ready.attemptId,
          action: 'RECOVERY_WRITE_FENCE_REJECTED',
        },
      });
      expect(rejections).toBe(4);
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_REQUIRED'));
    });

    it('rejects a fence for the wrong execution, a non-NET actor, or the same process', async () => {
      const ready = await uncertain();
      await expect(
        ready.fencer.fence(actor(), scopeId, ready.attemptId, {
          executionId: randomUUID(),
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_EXECUTION_MISMATCH'));
      await expect(
        ready.fencer.fence(noNet(), scopeId, ready.attemptId, {
          executionId: ready.executionId,
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      // This process sent the uncertain write, so it has not restarted.
      (
        ready.fencer as unknown as { workerInstanceId: string }
      ).workerInstanceId = 'previous-api-process';
      await expect(
        ready.fencer.fence(actor(), scopeId, ready.attemptId, {
          executionId: ready.executionId,
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_WORKER_NOT_RESTARTED'));
      expect(
        (await state(ready.attemptId)).events.filter(
          (e) => e.action === 'RECOVERY_WRITE_FENCE_ATTESTED',
        ),
      ).toHaveLength(0);
    });

    it('refuses a fence when no uncertain write exists', async () => {
      const ready = await readyPlan();
      ready.fake.unreachable = true;
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toMatchObject(code('RECOVERY_EXECUTION_READ_FAILED'));
      ready.fake.unreachable = false;
      await expect(
        ready.fencer.fence(actor(), scopeId, ready.attemptId, {
          executionId: await failedExecutionId(ready.attemptId),
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_NOT_REQUIRED'));
      // A certain failure needs no fence: inspection proceeds.
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).resolves.toBeDefined();
    });
  });

  describe('H3: supervised supersession of an interrupted recovery', () => {
    it('supersedes an interrupted execution, rotates the owner and allows a new attempt', async () => {
      const ready = await interrupted();
      const before = await state(ready.attemptId);
      const oldToken = before.target!.ownerToken;
      const result = await ready.superseder.supersede(
        actor(),
        scopeId,
        ready.attemptId,
        { reason: 'API host crashed during execution', ...ATTESTED },
      );
      expect(result).toMatchObject({
        status: 'SUPERSEDED',
        targetState: 'UNRESOLVED',
        targetRecoveryAttemptId: null,
        nextStep: 'INITIATE_RECOVERY',
      });
      const after = await state(ready.attemptId);
      expect(after.status).toBe('SUPERSEDED');
      expect(after.completedAt).not.toBeNull();
      expect(after.leaseState).toBe('UNRESOLVED');
      expect(after.target).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: null,
      });
      expect(after.target!.ownerToken).not.toBe(oldToken);
      const attempt = await db.policyRecoveryAttempt.findUniqueOrThrow({
        where: { id: ready.attemptId },
      });
      expect(attempt.failureCode).toBe('RECOVERY_SUPERSEDED');
      const event = after.events.find(
        (e) => e.action === 'RECOVERY_SUPERSEDED',
      );
      expect(event?.details).toMatchObject({
        reason: 'API host crashed during execution',
        previousAttemptStatus: 'VERIFYING',
        blockedBy: 'INTERRUPTED_EXECUTION',
        previousWorkersStopped: true,
        adguardStoppedAndRestarted: true,
      });
      expect(JSON.stringify(event)).not.toContain(oldToken);
      expect(JSON.stringify(event)).not.toContain(after.target!.ownerToken);
      // History is preserved: the start event is still there.
      expect(after.events.map((e) => e.action)).toContain(
        'RECOVERY_EXECUTION_STARTED',
      );
      expect(writes(ready.fake)).toBe(0);
      // A new attested attempt takes ownership and completes a full cycle.
      const next = await ready.recovery.initiate(actor(), scopeId, ATTESTED);
      expect(next.attemptId).not.toBe(ready.attemptId);
      await finishCycle(ready, next.attemptId);
      expect((await state(next.attemptId)).status).toBe('COMPLETED');
      expect((await state(ready.attemptId)).status).toBe('SUPERSEDED');
    });

    it('supersedes an execution failure that never reopened the attempt', async () => {
      const ready = await interrupted();
      // The failure was recorded by a path that left the attempt VERIFYING.
      await db.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: userId,
          scopeId,
          recoveryAttemptId: ready.attemptId,
          action: 'RECOVERY_EXECUTION_FAILED',
          outcome: 'UNRESOLVED',
          recoveryDetails: {
            schemaVersion: 1,
            executionId: (ready.started as { executionId: string }).executionId,
            stage: 'FINALIZE',
            adguardMayHaveChanged: true,
          },
        },
      });
      await ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
        reason: 'Stuck after failure',
        ...ATTESTED,
      });
      const s = await state(ready.attemptId);
      expect(
        s.events.find((e) => e.action === 'RECOVERY_SUPERSEDED')?.details,
      ).toMatchObject({ blockedBy: 'UNREOPENED_EXECUTION_FAILURE' });
    });

    it('rejects supersession without attestations, without a reason, or without NET', async () => {
      const ready = await interrupted();
      for (const [input, expected] of [
        [
          { reason: 'x', previousWorkersStopped: true },
          'RECOVERY_ATTESTATIONS_REQUIRED',
        ],
        [
          { reason: 'x', adguardStoppedAndRestarted: true },
          'RECOVERY_ATTESTATIONS_REQUIRED',
        ],
        [{ reason: '   ', ...ATTESTED }, 'RECOVERY_REASON_REQUIRED'],
        [{ reason: 'x'.repeat(501), ...ATTESTED }, 'RECOVERY_REASON_REQUIRED'],
      ] as const)
        await expect(
          ready.superseder.supersede(
            actor(),
            scopeId,
            ready.attemptId,
            input as never,
          ),
        ).rejects.toMatchObject(code(expected));
      await expect(
        ready.superseder.supersede(noNet(), scopeId, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      expect(
        await db.auditEvent.count({
          where: {
            recoveryAttemptId: ready.attemptId,
            action: 'RECOVERY_SUPERSESSION_REJECTED',
          },
        }),
      ).toBe(5);
      const s = await expectQuarantined(ready.attemptId);
      expect(s.status).toBe('VERIFYING');
    });

    it('refuses when the execution may still be running in this process', async () => {
      const ready = await interrupted();
      (
        ready.superseder as unknown as { workerInstanceId: string }
      ).workerInstanceId = 'previous-api-process';
      await expect(
        ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_EXECUTION_MAY_BE_RUNNING'));
      expect((await expectQuarantined(ready.attemptId)).status).toBe(
        'VERIFYING',
      );
    });

    it('refuses an executed attempt that is not blocked', async () => {
      const ready = await executed();
      await expect(
        ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_NOT_BLOCKED'));
      expect((await expectQuarantined(ready.attemptId)).status).toBe(
        'VERIFYING',
      );
    });

    it('refuses an attempt that is not VERIFYING', async () => {
      const ready = await readyPlan();
      await expect(
        ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('RECOVERY_ATTEMPT_NOT_ELIGIBLE'));
      expect((await expectQuarantined(ready.attemptId)).status).toBe(
        'AWAITING_OPERATOR_DECISIONS',
      );
    });

    it('refuses without the exact-scope grant or for another scope', async () => {
      const ready = await interrupted();
      const other = await db.enforcementScope.create({
        data: {
          name: 'Other scope',
          adapterType: 'ADGUARD_HOME',
          networkSelector: 'other',
          status: 'ACTIVE',
        },
      });
      await expect(
        ready.superseder.supersede(actor(), other.id, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toBeDefined();
      await db.userScopeGrant.updateMany({
        where: { userId, scopeId },
        data: { revokedAt: new Date(), revokedBy: userId },
      });
      await expect(
        ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toBeDefined();
      expect((await expectQuarantined(ready.attemptId)).status).toBe(
        'VERIFYING',
      );
    });

    it('lets exactly one of two concurrent supersessions succeed', async () => {
      const ready = await interrupted();
      const second = new PrismaClient();
      try {
        const otherDb = second as unknown as PrismaService;
        const otherOwnership = new PolicyTargetOwnershipService(otherDb);
        const rival = new PolicyRecoverySupersessionService(
          otherDb,
          new PolicyLeaseService(otherDb, otherOwnership),
          otherOwnership,
        );
        const results = await Promise.allSettled([
          ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
            reason: 'first',
            ...ATTESTED,
          }),
          rival.supersede(actor(), scopeId, ready.attemptId, {
            reason: 'second',
            ...ATTESTED,
          }),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      } finally {
        await second.$disconnect();
      }
      const s = await state(ready.attemptId);
      expect(
        s.events.filter((e) => e.action === 'RECOVERY_SUPERSEDED'),
      ).toHaveLength(1);
      expect(s.target).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: null,
      });
    });

    it('rejects the stale attempt and stale owner after supersession', async () => {
      const ready = await interrupted();
      await ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
        reason: 'crashed',
        ...ATTESTED,
      });
      const target = (await state(ready.attemptId)).target;
      // The interrupted worker resumes: it cannot write.
      await expect(
        internals(ready.executor).run(
          actor(),
          scopeId,
          ready.attemptId,
          ready.started,
        ),
      ).rejects.toBeDefined();
      expect(writes(ready.fake)).toBe(0);
      await expect(
        ready.verifier.verify(actor(), scopeId, ready.attemptId, ready.plan.id),
      ).rejects.toBeDefined();
      await expect(
        ready.finalizer.finalize(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toBeDefined();
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).rejects.toBeDefined();
      await expect(
        ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
          reason: 'again',
          ...ATTESTED,
        }),
      ).rejects.toBeDefined();
      const after = await state(ready.attemptId);
      expect(after.status).toBe('SUPERSEDED');
      expect(after.target).toEqual(target);
      expect(after.leaseState).toBe('UNRESOLVED');
      // A stale token cannot claim recovery ownership.
      await expect(
        db.$transaction((tx) =>
          ownership.assertRecoveryOwner(tx, 'prior-owner', ready.attemptId),
        ),
      ).rejects.toBeDefined();
    });

    it('still refuses an orphaned ACTIVE ownership row (not implemented: needs approval)', async () => {
      await db.policyTargetOwnership.update({
        where: { targetKey: ADGUARD_MVP_TARGET },
        data: { state: 'ACTIVE' },
      });
      const svc = services(new FakeAdGuardServer());
      await expect(
        svc.recovery.initiate(actor(), scopeId, ATTESTED),
      ).rejects.toBeDefined();
      expect(
        await db.policyTargetOwnership.findUnique({
          where: { targetKey: ADGUARD_MVP_TARGET },
        }),
      ).toMatchObject({ state: 'ACTIVE', ownerToken: 'prior-owner' });
      expect(await db.policyRecoveryAttempt.count()).toBe(0);
    });
  });

  describe('M4: NET role rechecked inside the final transaction', () => {
    const revokeNet = () =>
      db.userRole.update({
        where: { id: netRoleId },
        data: { revokedAt: new Date(), revokedBy: userId },
      });

    it('execution: NET revoked during the AdGuard read prevents every write', async () => {
      const ready = await readyPlan();
      ready.fake.duringNextRulesRead = async () => {
        await revokeNet();
      };
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      expect(writes(ready.fake)).toBe(0);
      const s = await expectQuarantined(ready.attemptId);
      expect(s.events.at(-1)?.details).toMatchObject({
        stage: 'REVALIDATION',
        adguardMayHaveChanged: false,
      });
    });

    it('execution: grant revoked during the AdGuard read prevents every write', async () => {
      const ready = await readyPlan();
      ready.fake.duringNextRulesRead = async () => {
        await db.userScopeGrant.updateMany({
          where: { userId, scopeId },
          data: { revokedAt: new Date(), revokedBy: userId },
        });
      };
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toBeDefined();
      expect(writes(ready.fake)).toBe(0);
      await expectQuarantined(ready.attemptId);
    });

    it('execution: NET revoked after the writes is an uncertain FINALIZE failure that needs a fence', async () => {
      const ready = await readyPlan();
      internals(ready.executor).workerInstanceId = 'previous-api-process';
      ready.fake.afterNextServicesUpdate = async () => {
        await revokeNet();
      };
      await expect(
        ready.executor.execute(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toBeDefined();
      const s = await expectQuarantined(ready.attemptId);
      expect(s.status).toBe('INSPECTING');
      expect(s.events.at(-1)).toMatchObject({
        action: 'RECOVERY_EXECUTION_FAILED',
        details: { stage: 'FINALIZE', adguardMayHaveChanged: true },
      });
      expect(
        s.events.filter((e) => e.action === 'RECOVERY_EXECUTION_COMPLETED'),
      ).toHaveLength(0);
      await db.userRole.update({
        where: { id: netRoleId },
        data: { revokedAt: null, revokedBy: null },
      });
      await expect(
        ready.inspector.inspect(actor(), scopeId, ready.attemptId),
      ).rejects.toMatchObject(code('RECOVERY_WRITE_FENCE_REQUIRED'));
    });

    it('verification: NET revoked during the AdGuard read records no result', async () => {
      const ready = await executed();
      ready.fake.duringNextRulesRead = async () => {
        await revokeNet();
      };
      await expect(
        ready.verifier.verify(actor(), scopeId, ready.attemptId, ready.plan.id),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      const s = await expectQuarantined(ready.attemptId);
      expect(s.status).toBe('VERIFYING');
      expect(
        s.events.filter((e) => e.action === 'RECOVERY_VERIFICATION_COMPLETED'),
      ).toHaveLength(0);
    });

    it('verification: grant revoked during the AdGuard read records no result', async () => {
      const ready = await executed();
      ready.fake.duringNextRulesRead = async () => {
        await db.userScopeGrant.updateMany({
          where: { userId, scopeId },
          data: { revokedAt: new Date(), revokedBy: userId },
        });
      };
      await expect(
        ready.verifier.verify(actor(), scopeId, ready.attemptId, ready.plan.id),
      ).rejects.toBeDefined();
      const s = await expectQuarantined(ready.attemptId);
      expect(
        s.events.filter((e) => e.action === 'RECOVERY_VERIFICATION_COMPLETED'),
      ).toHaveLength(0);
    });

    it('finalization: NET revoked during the AdGuard read releases nothing', async () => {
      const ready = await verified();
      ready.fake.duringNextRulesRead = async () => {
        await revokeNet();
      };
      await expect(
        ready.finalizer.finalize(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      await expectNotFinalized(ready.attemptId);
    });

    it('finalization: grant revoked during the AdGuard read releases nothing', async () => {
      const ready = await verified();
      ready.fake.duringNextRulesRead = async () => {
        await db.userScopeGrant.updateMany({
          where: { userId, scopeId },
          data: { revokedAt: new Date(), revokedBy: userId },
        });
      };
      await expect(
        ready.finalizer.finalize(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toBeDefined();
      await expectNotFinalized(ready.attemptId);
    });

    it('fence and supersession: a revoked NET assignment is refused', async () => {
      const ready = await uncertain();
      await revokeNet();
      await expect(
        ready.fencer.fence(actor(), scopeId, ready.attemptId, {
          executionId: ready.executionId,
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      await expect(
        ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
          reason: 'x',
          ...ATTESTED,
        }),
      ).rejects.toMatchObject(code('ACCESS_DENIED'));
      await expectQuarantined(ready.attemptId);
    });
  });

  describe('M2: policy status after recovery', () => {
    it('finalization still requires the latest verification to pass', async () => {
      const ready = await executed();
      await expect(
        ready.finalizer.finalize(
          actor(),
          scopeId,
          ready.attemptId,
          ready.plan.id,
        ),
      ).rejects.toBeDefined();
      await expectNotFinalized(ready.attemptId);
    });

    it('shows unresolved during recovery and restored, not unresolved, after finalization', async () => {
      const ready = await verified();
      const during = await ready.status.getScopeStatus(userId, scopeId);
      expect(during.statusFlags.unresolved).toBe(true);
      await ready.finalizer.finalize(
        actor(),
        scopeId,
        ready.attemptId,
        ready.plan.id,
      );
      const after = await ready.status.getScopeStatus(userId, scopeId);
      expect(after.statusFlags).toMatchObject({
        restored: true,
        unresolved: false,
      });
      // The stale APPLY operation is untouched and no operation was invented.
      expect(after.latestOperation).toMatchObject({
        resultState: 'UNRESOLVED',
      });
      expect(
        await db.policyOperation.count({ where: { policyLeaseId: leaseId } }),
      ).toBe(1);
    });

    it('a superseded attempt keeps the status unresolved', async () => {
      const ready = await interrupted();
      await ready.superseder.supersede(actor(), scopeId, ready.attemptId, {
        reason: 'crashed',
        ...ATTESTED,
      });
      const s = await ready.status.getScopeStatus(userId, scopeId);
      expect(s.statusFlags.unresolved).toBe(true);
      expect(s.statusFlags.restored).toBe(false);
    });
  });
});
