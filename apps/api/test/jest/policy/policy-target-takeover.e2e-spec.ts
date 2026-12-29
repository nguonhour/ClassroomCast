import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PolicyLeaseService } from '../../../src/modules/policy-enforcement/policy-lease.service';
import { PolicyOperationService } from '../../../src/modules/policy-enforcement/policy-operation.service';
import { PolicyRecoveryService } from '../../../src/modules/policy-enforcement/policy-recovery.service';
import { PolicyRecoveryInspectionService } from '../../../src/modules/policy-enforcement/policy-recovery-inspection.service';
import { PolicyRecoveryDecisionService } from '../../../src/modules/policy-enforcement/policy-recovery-decision.service';
import { PolicyRecoveryPreflightService } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';
import { PolicyRecoveryExecutionService } from '../../../src/modules/policy-enforcement/policy-recovery-execution.service';
import { PolicyRecoveryVerificationService } from '../../../src/modules/policy-enforcement/policy-recovery-verification.service';
import { PolicyRecoveryFinalizationService } from '../../../src/modules/policy-enforcement/policy-recovery-finalization.service';
import { PolicyTargetOwnershipService } from '../../../src/modules/policy-enforcement/policy-target-ownership.service';
import {
  PolicyTargetTakeoverService,
  type TargetTakeoverInput,
} from '../../../src/modules/policy-enforcement/policy-target-takeover.service';
import { ownerTokenDigest } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';
import { assignNetRole } from '../../fixtures/staff-role';

const CAMPUS_RULES = ['@@||school.local^', '||preexisting-malware.test^'];
const CRASH_RULE = '||crash.test^';

/**
 * Orphaned ACTIVE ownership: an ordinary APPLY/RESTORE runs in API process A
 * and stops at a crash point while holding the target. Process B (a second
 * Nest application, so a separate in-process held-token set) performs the
 * takeover and the recovery. "Crash" means process A never continues; tests
 * that let it continue model a previous owner resuming after the takeover.
 */
describe('Orphaned ACTIVE target takeover (PostgreSQL, fake AdGuard)', () => {
  const fake = new FakeAdGuardServer();
  let isolated: IsolatedPolicySchema;
  const apps: INestApplication<App>[] = [];
  let appA: INestApplication<App>;
  let appB: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let userId: string;
  let netRoleId: string;
  let scopeId: string;
  const actor = () => ({ id: userId, roles: ['NET'] as const });
  const noNet = () => ({ id: userId, roles: ['TCH'] as const });
  const code = (value: string) => ({ response: { code: value } });
  const INPUT: TargetTakeoverInput = {
    reason: 'API host crashed during a policy operation',
    previousWorkersStopped: true,
    adguardStoppedAndRestarted: true,
    workersStoppedBeforeAdguardRestart: true,
    classroomNoLongerRelyingOnPolicy: true,
  };

  async function startApi(): Promise<INestApplication<App>> {
    const client = fake.asClient();
    client.verifyManagementAuthentication = jest
      .fn()
      .mockResolvedValue(undefined);
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AdGuardClient)
      .useValue(client)
      .overrideProvider(DNS_RESOLVER_EXECUTOR)
      .useValue(fake.asDnsExecutor())
      .compile();
    const instance = mod.createNestApplication<INestApplication<App>>();
    await instance.init();
    apps.push(instance);
    return instance;
  }

  beforeEach(async () => {
    isolated = new IsolatedPolicySchema();
    await isolated.create();
    fake.reset();
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    process.env.POLICY_MAX_AUTO_RETRIES = '1';
    appA = await startApi();
    appB = await startApi();
    db = appA.get(PrismaService);
    fixtures = new ClassroomFixtures(db, appA.get(JoinCodeService));
    userId = await fixtures.createTeacher();
    netRoleId = await assignNetRole(db, userId);
    scopeId = await createScope();
  }, 60000);

  afterEach(async () => {
    fake.unreachable = false;
    for (const app of apps.splice(0)) await app.close();
    await isolated?.dispose();
  }, 60000);

  async function createScope(): Promise<string> {
    const scope = await db.enforcementScope.create({
      data: {
        name: `takeover-${randomUUID()}`,
        adapterType: 'ADGUARD_HOME',
        networkSelector: 'e2e',
        status: 'ACTIVE',
      },
    });
    await db.userScopeGrant.create({
      data: { userId, scopeId: scope.id, grantedBy: userId },
    });
    return scope.id;
  }

  async function createClass(onScope = scopeId): Promise<string> {
    const profile = await db.policyProfile.create({
      data: {
        name: `takeover-${randomUUID()}`,
        status: 'ACTIVE',
        versions: {
          create: {
            versionNumber: 1,
            content: {
              defaultMode: 'ALLOW_ALL',
              allowedDomains: [],
              blockedDomains: ['crash.test'],
            },
          },
        },
      },
    });
    // CREATED: a manual restore is refused for an OPEN class (D04 item 9).
    const classroom = await fixtures.createClassroom({
      teacherId: userId,
      scopeId: onScope,
      issuedAt: new Date(),
      state: 'CREATED',
    });
    await approveForScope(profile.id, onScope);
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { policyProfileId: profile.id },
    });
    return classroom.id;
  }

  /** A scope grant alone does not authorize a profile: approve it for the scope. */
  async function approveForScope(profileId: string, scopeId: string) {
    const assigned = await db.policyProfileScope.findUnique({
      where: { profileId_scopeId: { profileId, scopeId } },
    });
    if (assigned) return;
    const versions = await db.policyVersion.findMany({
      where: { profileId },
      select: { id: true },
    });
    await db.policyProfileScope.create({
      data: {
        profileId,
        scopeId,
        approvals: {
          create: versions.map(({ id }) => ({ version: { connect: { id } } })),
        },
      },
    });
  }

  const policy = (app: INestApplication<App>) =>
    app.get(PolicyOperationService);
  const takeover = (app: INestApplication<App> = appB) =>
    app.get(PolicyTargetTakeoverService);
  const ownershipOf = (app: INestApplication<App>) =>
    app.get(PolicyTargetOwnershipService);

  /** A promise that resolves when the hook is reached and blocks until released. */
  function gate() {
    let reached!: () => void;
    let release!: () => void;
    const atHook = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      atHook,
      release,
      hook: async () => {
        reached();
        await held;
      },
    };
  }

  /** Pause process A's next call of `method` on its ownership service. */
  function pauseOwnership(
    method: 'beforeMutation' | 'release' | 'markUnresolved',
  ) {
    const g = gate();
    const own = ownershipOf(appA);
    const original = own[method].bind(own) as (
      ...a: unknown[]
    ) => Promise<void>;
    jest
      .spyOn(own, method)
      .mockImplementationOnce(async (...args: unknown[]) => {
        await g.hook();
        return original(...args);
      });
    return g;
  }

  async function durable() {
    const [target, leases, operations, attempts, audits] = await Promise.all([
      db.policyTargetOwnership.findUnique({
        where: { targetKey: ADGUARD_MVP_TARGET },
      }),
      db.policyLease.findMany({
        orderBy: { createdAt: 'asc' },
        select: { id: true, leaseState: true, ownedChanges: true },
      }),
      db.policyOperation.findMany({
        orderBy: { requestedAt: 'asc' },
        select: {
          id: true,
          action: true,
          resultState: true,
          acceptedState: true,
          completedAt: true,
        },
      }),
      db.policyRecoveryAttempt.findMany({
        select: { id: true, status: true, policyLeaseId: true },
      }),
      db.auditEvent.count(),
    ]);
    return { target, leases, operations, attempts, audits };
  }

  /**
   * The previous owner resumes after the takeover. AdGuard was restarted, so
   * any request it still has in flight fails. It must change no durable row.
   */
  async function resumeFencedOwner(
    g: ReturnType<typeof gate>,
    operation: Promise<unknown>,
  ) {
    const before = await durable();
    fake.unreachable = true;
    g.release();
    await expect(operation).rejects.toMatchObject(
      code('ADGUARD_TARGET_OWNER_LOST'),
    );
    fake.unreachable = false;
    expect(await durable()).toEqual(before);
  }

  /** Full Phase 3–6 recovery in process B; ends with the target released. */
  async function recover(attemptId: string) {
    const inspector = appB.get(PolicyRecoveryInspectionService);
    const decisions = appB.get(PolicyRecoveryDecisionService);
    const inspection = await inspector.inspect(actor(), scopeId, attemptId);
    for (const finding of inspection.findings)
      await decisions.record(actor(), scopeId, attemptId, finding.id, {
        inspectionRevision: inspection.inspectionRevision,
        decision: 'REMOVE',
        reason: 'ClassroomCast classroom entry',
      });
    const plan = await appB
      .get(PolicyRecoveryPreflightService)
      .preflight(actor(), scopeId, attemptId, inspection.inspectionRevision);
    await appB
      .get(PolicyRecoveryExecutionService)
      .execute(actor(), scopeId, attemptId, plan.id);
    await appB
      .get(PolicyRecoveryVerificationService)
      .verify(actor(), scopeId, attemptId, plan.id);
    await appB
      .get(PolicyRecoveryFinalizationService)
      .finalize(actor(), scopeId, attemptId, plan.id);
    expect(await db.policyTargetOwnership.count()).toBe(0);
    expect(fake.userRules).toEqual(CAMPUS_RULES);
  }

  /** Takeover succeeded: everything quarantined and bound to one attempt. */
  async function expectQuarantined(
    result: Awaited<ReturnType<PolicyTargetTakeoverService['takeOver']>>,
    previousToken: string,
    leaseId: string,
    previousLeaseState: string,
  ) {
    expect(result).toMatchObject({
      status: 'INSPECTING',
      targetState: 'UNRESOLVED',
      policyLeaseId: leaseId,
      previousLeaseState,
    });
    const s = await durable();
    expect(s.target).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: result.attemptId,
    });
    expect(s.target!.ownerToken).not.toBe(previousToken);
    expect(s.leases.find((l) => l.id === leaseId)?.leaseState).toBe(
      'UNRESOLVED',
    );
    expect(s.attempts).toEqual([
      { id: result.attemptId, status: 'INSPECTING', policyLeaseId: leaseId },
    ]);
    expect(s.operations.filter((o) => o.resultState === 'PENDING')).toEqual([]);
    for (const id of result.quarantinedOperationIds) {
      const op = s.operations.find((o) => o.id === id)!;
      expect(op.resultState).toBe('UNRESOLVED');
      expect(op.completedAt).not.toBeNull();
    }
    const event = await db.auditEvent.findFirstOrThrow({
      where: {
        recoveryAttemptId: result.attemptId,
        action: 'POLICY_TARGET_TAKEN_OVER',
      },
    });
    expect(event).toMatchObject({ actorUserId: userId, scopeId });
    expect(event.recoveryDetails).toMatchObject({
      reason: INPUT.reason,
      previousWorkersStopped: true,
      adguardStoppedAndRestarted: true,
      workersStoppedBeforeAdguardRestart: true,
      classroomNoLongerRelyingOnPolicy: true,
      policyLeaseId: leaseId,
      previousLeaseState,
      previousOwnerTokenDigest: ownerTokenDigest(previousToken),
      newOwnerTokenDigest: ownerTokenDigest(s.target!.ownerToken),
    });
    const serialized = JSON.stringify(
      await db.auditEvent.findMany({
        where: { recoveryAttemptId: result.attemptId },
      }),
    );
    expect(serialized).not.toContain(previousToken);
    expect(serialized).not.toContain(s.target!.ownerToken);
    expect(
      await db.auditEvent.count({
        where: {
          recoveryAttemptId: result.attemptId,
          action: 'RECOVERY_INITIATED',
        },
      }),
    ).toBe(1);
    const status = await policy(appB).getScopeStatus(userId, scopeId);
    expect(status.statusFlags.unresolved).toBe(true);
    return s;
  }

  /** The teacher ended every class: persisted ENDED, as takeover requires. */
  const endClasses = () =>
    db.classroomSession.updateMany({
      where: { classroomState: { not: 'ENDED' } },
      data: { classroomState: 'ENDED', endedAt: new Date() },
    });

  async function activeToken(): Promise<string> {
    const row = await db.policyTargetOwnership.findUniqueOrThrow({
      where: { targetKey: ADGUARD_MVP_TARGET },
    });
    expect(row.state).toBe('ACTIVE');
    return row.ownerToken;
  }

  const onlyLease = async () =>
    (await db.policyLease.findFirstOrThrow({ orderBy: { createdAt: 'desc' } }))
      .id;

  async function appliedClass() {
    const classroomSessionId = await createClass();
    const applied = await policy(appA).applyPolicy(userId, scopeId, {
      classroomSessionId,
    });
    expect(applied.lease.leaseState).toBe('VERIFIED');
    expect(fake.userRules).toContain(CRASH_RULE);
    return { classroomSessionId, leaseId: applied.lease.id };
  }

  async function expectRefusedAndUntouched(
    expected: string,
    input: Partial<TargetTakeoverInput> = INPUT,
    who: ReturnType<typeof actor> | ReturnType<typeof noNet> = actor(),
    app = appB,
  ) {
    const before = await durable();
    await expect(
      takeover(app).takeOver(who, scopeId, input as TargetTakeoverInput),
    ).rejects.toMatchObject(code(expected));
    const after = await durable();
    expect({ ...after, audits: 0 }).toEqual({ ...before, audits: 0 });
    expect(after.audits).toBe(before.audits + 1);
    expect(
      await db.auditEvent.count({
        where: { action: 'POLICY_TARGET_TAKEOVER_REJECTED' },
      }),
    ).toBeGreaterThan(0);
  }

  describe('APPLY crash points', () => {
    it('A0 with no lease: refused, ownership untouched, owner may finish', async () => {
      const classroomSessionId = await createClass();
      const g = gate();
      fake.duringNextRulesRead = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      await expectRefusedAndUntouched('RECOVERY_LEASE_REVIEW_REQUIRED');
      expect(await activeToken()).toBe(token);
      g.release();
      expect((await applying).lease.leaseState).toBe('VERIFIED');
      expect(await db.policyRecoveryAttempt.count()).toBe(0);
    });

    it('A0 with an earlier class lease: quarantines that lease conservatively', async () => {
      const first = await appliedClass();
      await db.classroomSession.update({
        where: { id: first.classroomSessionId },
        data: { classroomState: 'ENDED', endedAt: new Date() },
      });
      const second = await createClass();
      const g = gate();
      fake.duringNextRulesRead = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId: second,
      });
      await g.atHook;
      const token = await activeToken();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, token, first.leaseId, 'VERIFIED');
      expect(result.quarantinedOperationIds).toEqual([]);
      const event = await db.auditEvent.findFirstOrThrow({
        where: { action: 'POLICY_TARGET_TAKEN_OVER' },
      });
      expect(event.classroomSessionId).toBe(first.classroomSessionId);
      expect(event.recoveryDetails).toMatchObject({
        classroomSessionId: first.classroomSessionId,
        classroomStateAtTakeover: 'ENDED',
      });
      // The completed APPLY keeps its history.
      expect(
        (await durable()).operations.map((o) => [o.action, o.resultState]),
      ).toEqual([['APPLY', 'COMPLETED']]);
      await resumeFencedOwner(g, applying);
      await recover(result.attemptId);
      expect(
        (
          await db.policyLease.findUniqueOrThrow({
            where: { id: first.leaseId },
          })
        ).leaseState,
      ).toBe('RESTORED');
    });

    it('A1 lease committed, before the write: quarantined, then recovered', async () => {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('beforeMutation');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      const leaseId = await onlyLease();
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      const s = await expectQuarantined(result, token, leaseId, 'APPLYING');
      expect(result.quarantinedOperationIds).toHaveLength(1);
      expect(s.operations[0]).toMatchObject({
        action: 'APPLY',
        resultState: 'UNRESOLVED',
        acceptedState: null,
      });
      expect(fake.setRulesCalls).toBe(0);
      await resumeFencedOwner(g, applying);
      expect(fake.setRulesCalls).toBe(0);
      await recover(result.attemptId);
    });

    it('A2 write in flight: the old owner sends nothing after AdGuard restarts', async () => {
      const classroomSessionId = await createClass();
      const g = gate();
      fake.beforeNextSetRules = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, token, await onlyLease(), 'APPLYING');
      await resumeFencedOwner(g, applying);
      expect(fake.userRules).toEqual(CAMPUS_RULES);
      await recover(result.attemptId);
    });

    it('A3 write applied, before database finalization: recovery removes it', async () => {
      const classroomSessionId = await createClass();
      const g = gate();
      fake.afterNextSetRules = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      expect(fake.userRules).toContain(CRASH_RULE);
      const token = await activeToken();
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, token, await onlyLease(), 'APPLYING');
      await resumeFencedOwner(g, applying);
      expect(fake.userRules).toContain(CRASH_RULE);
      await recover(result.attemptId);
    });

    it('A4 verified, before release: quarantined, completed operation untouched', async () => {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('release');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      const s = await expectQuarantined(
        result,
        token,
        await onlyLease(),
        'VERIFIED',
      );
      expect(result.quarantinedOperationIds).toEqual([]);
      expect(s.operations[0]).toMatchObject({ resultState: 'COMPLETED' });
      await resumeFencedOwner(g, applying);
      await recover(result.attemptId);
    });

    it('A5 lease UNRESOLVED, before the row was marked: quarantined', async () => {
      const classroomSessionId = await createClass();
      fake.failNextSetRulesCount = 1;
      const g = pauseOwnership('markUnresolved');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      const s = await expectQuarantined(
        result,
        token,
        await onlyLease(),
        'UNRESOLVED',
      );
      expect(result.quarantinedOperationIds).toEqual([]);
      expect(s.operations[0]).toMatchObject({ resultState: 'UNRESOLVED' });
      await resumeFencedOwner(g, applying);
      await recover(result.attemptId);
    });
  });

  describe('RESTORE crash points', () => {
    async function restoreStoppedAt(pause: () => ReturnType<typeof gate>) {
      const applied = await appliedClass();
      const g = pause();
      const restoring = policy(appA).restorePolicy(userId, scopeId);
      await g.atHook;
      return { ...applied, g, restoring, token: await activeToken() };
    }

    it('R1 before the write: quarantined with the RESTORE operation', async () => {
      const r = await restoreStoppedAt(() => pauseOwnership('beforeMutation'));
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      const s = await expectQuarantined(
        result,
        r.token,
        r.leaseId,
        'RESTORING',
      );
      expect(s.operations.map((o) => [o.action, o.resultState])).toEqual([
        ['APPLY', 'COMPLETED'],
        ['RESTORE', 'UNRESOLVED'],
      ]);
      await resumeFencedOwner(r.g, r.restoring);
      expect(fake.userRules).toContain(CRASH_RULE);
      await recover(result.attemptId);
    });

    it('R2 write in flight', async () => {
      const r = await restoreStoppedAt(() => {
        const g = gate();
        fake.beforeNextSetRules = g.hook;
        return g;
      });
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, r.token, r.leaseId, 'RESTORING');
      await resumeFencedOwner(r.g, r.restoring);
      await recover(result.attemptId);
    });

    it('R3 write applied, before database finalization', async () => {
      const r = await restoreStoppedAt(() => {
        const g = gate();
        fake.afterNextSetRules = g.hook;
        return g;
      });
      expect(fake.userRules).toEqual(CAMPUS_RULES);
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, r.token, r.leaseId, 'RESTORING');
      await resumeFencedOwner(r.g, r.restoring);
      await recover(result.attemptId);
    });

    it('R4 restored, before release (no lease): refused, owner may finish', async () => {
      const r = await restoreStoppedAt(() => pauseOwnership('release'));
      expect(
        (await db.policyLease.findUniqueOrThrow({ where: { id: r.leaseId } }))
          .leaseState,
      ).toBe('RESTORED');
      await expectRefusedAndUntouched('RECOVERY_LEASE_REVIEW_REQUIRED');
      expect(await activeToken()).toBe(r.token);
      r.g.release();
      expect((await r.restoring).lease.leaseState).toBe('RESTORED');
      expect(await db.policyTargetOwnership.count()).toBe(0);
    });
  });

  describe('live owners and concurrency', () => {
    it('refuses while this process still holds the token; the owner then finishes', async () => {
      const classroomSessionId = await createClass();
      const g = gate();
      fake.afterNextSetRules = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      await expectRefusedAndUntouched(
        'TARGET_OWNER_MAY_BE_RUNNING',
        INPUT,
        actor(),
        appA,
      );
      expect(await activeToken()).toBe(token);
      g.release();
      expect((await applying).lease.leaseState).toBe('VERIFIED');
      expect(await db.policyTargetOwnership.count()).toBe(0);
    });

    it('a previous owner that keeps running cannot change the database (attestation violated)', async () => {
      const classroomSessionId = await createClass();
      const g = gate();
      fake.beforeNextSetRules = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      await endClasses();
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      const before = await durable();
      // AdGuard was NOT restarted: the old request lands after the takeover.
      g.release();
      await expect(applying).rejects.toMatchObject(
        code('ADGUARD_TARGET_OWNER_LOST'),
      );
      expect(fake.userRules).toContain(CRASH_RULE);
      expect(await durable()).toEqual(before);
      // A fresh inspection observes what actually happened.
      const inspection = await appB
        .get(PolicyRecoveryInspectionService)
        .inspect(actor(), scopeId, result.attemptId);
      expect(inspection.findings.map((f) => f.value)).toContain(CRASH_RULE);
      await recover(result.attemptId);
    });

    it('the old owner token cannot release, mark or pass owner checks after takeover', async () => {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('beforeMutation');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      await endClasses();
      await takeover().takeOver(actor(), scopeId, INPUT);
      const before = await durable();
      const own = new PolicyTargetOwnershipService(db);
      await expect(own.release(token)).rejects.toMatchObject(
        code('ADGUARD_TARGET_OWNER_LOST'),
      );
      await expect(own.markUnresolved(token)).rejects.toMatchObject(
        code('ADGUARD_TARGET_OWNER_LOST'),
      );
      await expect(
        db.$transaction((tx) => own.assertOwner(tx, token)),
      ).rejects.toMatchObject(code('ADGUARD_TARGET_OWNER_LOST'));
      expect(await durable()).toEqual(before);
      await resumeFencedOwner(g, applying);
    });

    it('the conditional takeover update matches only an ACTIVE row with the observed token', async () => {
      const attempt = await db.policyRecoveryAttempt.create({
        data: {
          targetKey: ADGUARD_MVP_TARGET,
          scopeId,
          initiatedByUserId: userId,
          status: 'INSPECTING',
          workersStoppedAttestedAt: new Date(),
          adguardRestartAttestedAt: new Date(),
        },
      });
      const own = new PolicyTargetOwnershipService(db);
      await db.policyTargetOwnership.create({
        data: {
          targetKey: ADGUARD_MVP_TARGET,
          ownerToken: 'observed',
          state: 'ACTIVE',
        },
      });
      await expect(
        db.$transaction((tx) => own.takeOverOrphan(tx, 'other', attempt.id)),
      ).rejects.toMatchObject(code('ADGUARD_TARGET_OWNER_LOST'));
      await db.policyTargetOwnership.update({
        where: { targetKey: ADGUARD_MVP_TARGET },
        data: { state: 'UNRESOLVED' },
      });
      await expect(
        db.$transaction((tx) => own.takeOverOrphan(tx, 'observed', attempt.id)),
      ).rejects.toMatchObject(code('ADGUARD_TARGET_OWNER_LOST'));
      expect(
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        }),
      ).toMatchObject({
        ownerToken: 'observed',
        state: 'UNRESOLVED',
        recoveryAttemptId: null,
      });
    });

    it('lets exactly one of two concurrent takeovers succeed', async () => {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('beforeMutation');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      await endClasses();
      const appC = await startApi();
      const results = await Promise.allSettled([
        takeover(appB).takeOver(actor(), scopeId, INPUT),
        takeover(appC).takeOver(actor(), scopeId, INPUT),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected');
      expect(rejected?.reason).toMatchObject(
        code('TARGET_TAKEOVER_NOT_APPLICABLE'),
      );
      const s = await durable();
      expect(s.attempts).toHaveLength(1);
      expect(s.target).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: s.attempts[0].id,
      });
      expect(
        await db.auditEvent.count({
          where: { action: 'POLICY_TARGET_TAKEN_OVER' },
        }),
      ).toBe(1);
      await resumeFencedOwner(g, applying);
    });

    it('rolls everything back when the takeover transaction fails after the ownership update', async () => {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('beforeMutation');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      const token = await activeToken();
      const ownB = ownershipOf(appB);
      const original = ownB.takeOverOrphan.bind(ownB);
      jest
        .spyOn(ownB, 'takeOverOrphan')
        .mockImplementationOnce(async (tx, owner, attemptId) => {
          await original(tx, owner, attemptId);
          throw new Error('process crashed mid-transaction');
        });
      await endClasses();
      const before = await durable();
      await expect(
        takeover().takeOver(actor(), scopeId, INPUT),
      ).rejects.toThrow('process crashed mid-transaction');
      const after = await durable();
      expect({ ...after, audits: 0 }).toEqual({ ...before, audits: 0 });
      expect(after.target).toMatchObject({
        state: 'ACTIVE',
        ownerToken: token,
      });
      expect(after.operations[0].resultState).toBe('PENDING');
      // Retrying after the failure succeeds.
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, token, await onlyLease(), 'APPLYING');
      await resumeFencedOwner(g, applying);
    });
  });

  describe('authorization, attestations and confirmation', () => {
    async function orphanAtA1() {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('beforeMutation');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      return { g, applying, token: await activeToken() };
    }

    it('requires the classroom confirmation', async () => {
      const o = await orphanAtA1();
      for (const value of [undefined, false])
        await expectRefusedAndUntouched(
          'TARGET_TAKEOVER_CONFIRMATION_REQUIRED',
          { ...INPUT, classroomNoLongerRelyingOnPolicy: value as never },
        );
      await resumeFencedOwnerAfterRefusals(o);
    });

    it('requires every attestation, including workers stopped before AdGuard restarted, and a reason', async () => {
      const o = await orphanAtA1();
      for (const missing of [
        'previousWorkersStopped',
        'adguardStoppedAndRestarted',
        'workersStoppedBeforeAdguardRestart',
      ] as const) {
        await expectRefusedAndUntouched('RECOVERY_ATTESTATIONS_REQUIRED', {
          ...INPUT,
          [missing]: false,
        });
        const { [missing]: _omitted, ...rest } = INPUT;
        void _omitted;
        await expectRefusedAndUntouched('RECOVERY_ATTESTATIONS_REQUIRED', rest);
      }
      await expectRefusedAndUntouched('RECOVERY_REASON_REQUIRED', {
        ...INPUT,
        reason: '   ',
      });
      await resumeFencedOwnerAfterRefusals(o);
    });

    it('requires the NET role', async () => {
      const o = await orphanAtA1();
      await expectRefusedAndUntouched('ACCESS_DENIED', INPUT, noNet());
      await resumeFencedOwnerAfterRefusals(o);
    });

    it('rechecks the NET assignment inside the transaction', async () => {
      const o = await orphanAtA1();
      const leases = appB.get(PolicyLeaseService);
      const original = leases.authorizeScopeRead.bind(leases);
      jest
        .spyOn(leases, 'authorizeScopeRead')
        .mockImplementationOnce(async (...args) => {
          const scope = await original(...args);
          await db.userRole.update({
            where: { id: netRoleId },
            data: { revokedAt: new Date(), revokedBy: userId },
          });
          return scope;
        });
      await expectRefusedAndUntouched('ACCESS_DENIED');
      await db.userRole.update({
        where: { id: netRoleId },
        data: { revokedAt: null, revokedBy: null },
      });
      await resumeFencedOwnerAfterRefusals(o);
    });

    it('rechecks the exact-scope grant inside the transaction', async () => {
      const o = await orphanAtA1();
      const leases = appB.get(PolicyLeaseService);
      const original = leases.authorizeScopeRead.bind(leases);
      jest
        .spyOn(leases, 'authorizeScopeRead')
        .mockImplementationOnce(async (...args) => {
          const scope = await original(...args);
          await db.userScopeGrant.updateMany({
            where: { userId, scopeId },
            data: { revokedAt: new Date(), revokedBy: userId },
          });
          return scope;
        });
      const before = await durable();
      await expect(
        takeover().takeOver(actor(), scopeId, INPUT),
      ).rejects.toBeDefined();
      const after = await durable();
      expect({ ...after, audits: 0 }).toEqual({ ...before, audits: 0 });
      await db.userScopeGrant.updateMany({
        where: { userId, scopeId },
        data: { revokedAt: null, revokedBy: null },
      });
      await resumeFencedOwnerAfterRefusals(o);
    });

    it('refuses a scope other than the lease scope, and two active leases', async () => {
      const o = await orphanAtA1();
      const other = await createScope();
      const before = await durable();
      await expect(
        takeover().takeOver(actor(), other, INPUT),
      ).rejects.toMatchObject(code('RECOVERY_LEASE_REVIEW_REQUIRED'));
      const otherClass = await createClass(other);
      const version = await db.policyVersion.findFirstOrThrow();
      const extra = await db.policyLease.create({
        data: {
          classroomSessionId: otherClass,
          scopeId: other,
          policyVersionId: version.id,
          leaseState: 'VERIFIED',
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await expect(
        takeover().takeOver(actor(), scopeId, INPUT),
      ).rejects.toMatchObject(code('RECOVERY_LEASE_REVIEW_REQUIRED'));
      const after = await durable();
      expect(after.target).toEqual(before.target);
      expect(after.attempts).toEqual([]);
      await db.policyLease.update({
        where: { id: extra.id },
        data: { leaseState: 'RESTORED' },
      });
      await resumeFencedOwnerAfterRefusals(o);
    });

    it('refuses when no ownership row exists or it is already UNRESOLVED', async () => {
      await expectRefusedAndUntouched('TARGET_TAKEOVER_NOT_APPLICABLE');
      await db.policyTargetOwnership.create({
        data: {
          targetKey: ADGUARD_MVP_TARGET,
          ownerToken: 'quarantined',
          state: 'UNRESOLVED',
        },
      });
      await expectRefusedAndUntouched('TARGET_TAKEOVER_NOT_APPLICABLE');
      expect(
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        }),
      ).toMatchObject({ state: 'UNRESOLVED', ownerToken: 'quarantined' });
    });

    /** After refusals the row is still the old owner's: it may finish normally. */
    async function resumeFencedOwnerAfterRefusals(o: {
      g: ReturnType<typeof gate>;
      applying: Promise<unknown>;
      token: string;
    }) {
      expect(await activeToken()).toBe(o.token);
      o.g.release();
      await expect(o.applying).resolves.toBeDefined();
    }
  });

  describe('server-side classroom state verification', () => {
    /** Orphan at A1: lease APPLYING with its PENDING APPLY, class still OPEN. */
    async function orphan() {
      const classroomSessionId = await createClass();
      const g = pauseOwnership('beforeMutation');
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      return {
        classroomSessionId,
        g,
        applying,
        token: await activeToken(),
        leaseId: await onlyLease(),
      };
    }

    /** After a refusal the row is still the old owner's; let it settle. */
    async function finishOwner(o: {
      g: ReturnType<typeof gate>;
      applying: Promise<unknown>;
    }) {
      o.g.release();
      await o.applying.catch(() => undefined);
    }

    const setState = (id: string, classroomState: string) =>
      db.classroomSession.update({
        where: { id },
        data: {
          classroomState,
          endedAt: classroomState === 'ENDED' ? new Date() : null,
        },
      });

    /** Resolves once some backend is waiting on a lock held by `pid`. */
    async function blockedBy(pid: number) {
      for (let i = 0; i < 200; i += 1) {
        const [row] = await db.$queryRaw<{ waiting: bigint }[]>`
          SELECT count(*) AS waiting FROM pg_stat_activity
          WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
        if (row.waiting > 0n) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error('no backend became blocked');
    }

    /** An uncommitted classroom change on its own connection, held open. */
    function heldClassroomChange(id: string, classroomState: string) {
      const g = gate();
      let pid!: number;
      const started = new Promise<void>((resolve, reject) => {
        void db
          .$transaction(
            async (tx) => {
              const [me] = await tx.$queryRaw<{ pid: number }[]>`
                SELECT pg_backend_pid() AS pid`;
              pid = me.pid;
              await tx.classroomSession.update({
                where: { id },
                data: {
                  classroomState,
                  endedAt: classroomState === 'ENDED' ? new Date() : null,
                },
              });
              resolve();
              await g.hook();
            },
            { timeout: 30000 },
          )
          .catch(reject);
      });
      return { started, commit: g.release, pid: () => pid };
    }

    // A class that has not started closing may still rely on the policy.
    for (const state of ['OPEN', 'CREATED'])
      it(`refuses when the classroom is ${state}, despite the operator confirmation`, async () => {
        const o = await orphan();
        await setState(o.classroomSessionId, state);
        await expectRefusedAndUntouched('TARGET_TAKEOVER_CLASSROOM_ACTIVE');
        expect(await activeToken()).toBe(o.token);
        expect((await durable()).operations[0].resultState).toBe('PENDING');
        await finishOwner(o);
      });

    it('proceeds when the classroom is persisted as ENDED and records it', async () => {
      const o = await orphan();
      await setState(o.classroomSessionId, 'ENDED');
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, o.token, o.leaseId, 'APPLYING');
      const event = await db.auditEvent.findFirstOrThrow({
        where: { action: 'POLICY_TARGET_TAKEN_OVER' },
      });
      expect(event.recoveryDetails).toMatchObject({
        classroomSessionId: o.classroomSessionId,
        classroomStateAtTakeover: 'ENDED',
        classroomNoLongerRelyingOnPolicy: true,
      });
      await resumeFencedOwner(o.g, o.applying);
      await recover(result.attemptId);
    });

    it('proceeds when the classroom is ENDING (closing, restoration pending) and records it', async () => {
      const o = await orphan();
      await setState(o.classroomSessionId, 'ENDING');
      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, o.token, o.leaseId, 'APPLYING');
      const event = await db.auditEvent.findFirstOrThrow({
        where: { action: 'POLICY_TARGET_TAKEN_OVER' },
      });
      expect(event.recoveryDetails).toMatchObject({
        classroomSessionId: o.classroomSessionId,
        classroomStateAtTakeover: 'ENDING',
        classroomNoLongerRelyingOnPolicy: true,
      });
      await resumeFencedOwner(o.g, o.applying);
      // Takeover changes no classroom state; the class stays closing.
      expect(
        (
          await db.classroomSession.findUniqueOrThrow({
            where: { id: o.classroomSessionId },
          })
        ).classroomState,
      ).toBe('ENDING');
      await recover(result.attemptId);
    });

    it('an ENDING class after an ambiguous write: a failed takeover keeps the orphan, a retry quarantines it', async () => {
      const classroomSessionId = await createClass();
      const g = gate();
      fake.afterNextSetRules = g.hook;
      const applying = policy(appA).applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await g.atHook;
      expect(fake.userRules).toContain(CRASH_RULE);
      const token = await activeToken();
      const leaseId = await onlyLease();
      await setState(classroomSessionId, 'ENDING');

      const ownB = ownershipOf(appB);
      const original = ownB.takeOverOrphan.bind(ownB);
      jest
        .spyOn(ownB, 'takeOverOrphan')
        .mockImplementationOnce(async (tx, owner, attemptId) => {
          await original(tx, owner, attemptId);
          throw new Error('process crashed mid-transaction');
        });
      const before = await durable();
      await expect(
        takeover().takeOver(actor(), scopeId, INPUT),
      ).rejects.toThrow('process crashed mid-transaction');
      const after = await durable();
      expect({ ...after, audits: 0 }).toEqual({ ...before, audits: 0 });
      expect(after.target).toMatchObject({
        state: 'ACTIVE',
        ownerToken: token,
      });
      expect(after.operations[0].resultState).toBe('PENDING');

      const result = await takeover().takeOver(actor(), scopeId, INPUT);
      await expectQuarantined(result, token, leaseId, 'APPLYING');
      await resumeFencedOwner(g, applying);
      // Nothing released or removed the uncertain write: recovery decides.
      expect(fake.userRules).toContain(CRASH_RULE);
      expect(
        await db.policyTargetOwnership.findUnique({
          where: { targetKey: ADGUARD_MVP_TARGET },
        }),
      ).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: result.attemptId,
      });
      await recover(result.attemptId);
    });

    it('refuses an unrecognised classroom state', async () => {
      const o = await orphan();
      await setState(o.classroomSessionId, 'PAUSED');
      await expectRefusedAndUntouched('TARGET_TAKEOVER_CLASSROOM_UNVERIFIED');
      await setState(o.classroomSessionId, 'ENDED');
      await finishOwner(o);
    });

    it('refuses a classroom that belongs to another scope', async () => {
      const o = await orphan();
      const other = await createScope();
      await db.classroomSession.update({
        where: { id: o.classroomSessionId },
        data: { scopeId: other, classroomState: 'ENDED', endedAt: new Date() },
      });
      await expectRefusedAndUntouched('TARGET_TAKEOVER_CLASSROOM_UNVERIFIED');
      await finishOwner(o);
    });

    it('refuses when the lease classroom is missing', async () => {
      const o = await orphan();
      // Only possible without the foreign key; this schema is disposable.
      await db.$executeRawUnsafe(
        'ALTER TABLE policy_leases DROP CONSTRAINT policy_lease_classroom_fk',
      );
      await db.$executeRaw`
        UPDATE policy_leases SET classroom_session_id = ${randomUUID()}::uuid
        WHERE id = ${o.leaseId}::uuid`;
      await expectRefusedAndUntouched('TARGET_TAKEOVER_CLASSROOM_UNVERIFIED');
      await finishOwner(o);
    });

    it('a concurrent reopening that commits first is seen, and the takeover is refused', async () => {
      const o = await orphan();
      await setState(o.classroomSessionId, 'ENDED');
      const change = heldClassroomChange(o.classroomSessionId, 'OPEN');
      await change.started;
      const before = await durable();
      const attempt = takeover().takeOver(actor(), scopeId, INPUT);
      attempt.catch(() => undefined);
      // The takeover waits on the classroom row instead of reading ENDED.
      await blockedBy(change.pid());
      change.commit();
      await expect(attempt).rejects.toMatchObject(
        code('TARGET_TAKEOVER_CLASSROOM_ACTIVE'),
      );
      const after = await durable();
      expect(after.target).toEqual(before.target);
      expect(after.leases).toEqual(before.leases);
      expect(after.operations).toEqual(before.operations);
      expect(after.attempts).toEqual([]);
      await finishOwner(o);
    });

    it('a concurrent end that commits first is seen, and the takeover proceeds', async () => {
      const o = await orphan();
      const change = heldClassroomChange(o.classroomSessionId, 'ENDED');
      await change.started;
      const attempt = takeover().takeOver(actor(), scopeId, INPUT);
      attempt.catch(() => undefined);
      await blockedBy(change.pid());
      change.commit();
      const result = await attempt;
      await expectQuarantined(result, o.token, o.leaseId, 'APPLYING');
      await resumeFencedOwner(o.g, o.applying);
    });

    it('a classroom change cannot land while the takeover holds the classroom lock', async () => {
      const o = await orphan();
      await setState(o.classroomSessionId, 'ENDED');
      const paused = gate();
      let takeoverPid!: number;
      const ownB = ownershipOf(appB);
      const original = ownB.takeOverOrphan.bind(ownB);
      jest
        .spyOn(ownB, 'takeOverOrphan')
        .mockImplementationOnce(async (tx, owner, attemptId) => {
          const [me] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid`;
          takeoverPid = me.pid;
          await paused.hook();
          return original(tx, owner, attemptId);
        });
      const attempt = takeover().takeOver(actor(), scopeId, INPUT);
      await paused.atHook;
      // A classroom transition (here: reopening) must wait for the takeover.
      // Prisma queries are lazy; `then` sends the UPDATE now.
      const reopen = setState(o.classroomSessionId, 'OPEN').then(() => 'done');
      await blockedBy(takeoverPid);
      paused.release();
      const result = await attempt;
      expect(await reopen).toBe('done');
      // The takeover decided on the ENDED state it held locked.
      const event = await db.auditEvent.findFirstOrThrow({
        where: { action: 'POLICY_TARGET_TAKEN_OVER' },
      });
      expect(event.recoveryDetails).toMatchObject({
        classroomStateAtTakeover: 'ENDED',
      });
      expect(result.status).toBe('INSPECTING');
      await setState(o.classroomSessionId, 'ENDED');
      await resumeFencedOwner(o.g, o.applying);
    });
  });

  it('a normal initiate still refuses an ACTIVE row (Stage 1 unchanged)', async () => {
    const classroomSessionId = await createClass();
    const g = pauseOwnership('beforeMutation');
    const applying = policy(appA).applyPolicy(userId, scopeId, {
      classroomSessionId,
    });
    await g.atHook;
    await expect(
      appB.get(PolicyRecoveryService).initiate(actor(), scopeId, {
        previousWorkersStopped: true,
        adguardStoppedAndRestarted: true,
      }),
    ).rejects.toMatchObject(code('ADGUARD_RECOVERY_TARGET_UNAVAILABLE'));
    g.release();
    expect(
      ((await applying) as { lease: { leaseState: string } }).lease.leaseState,
    ).toBe('VERIFIED');
  });
});
