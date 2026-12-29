import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { PolicyOperationStatusResponse } from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { PolicyRecoveryDecisionService } from '../../../src/modules/policy-enforcement/policy-recovery-decision.service';
import { PolicyRecoveryExecutionService } from '../../../src/modules/policy-enforcement/policy-recovery-execution.service';
import { PolicyRecoveryFinalizationService } from '../../../src/modules/policy-enforcement/policy-recovery-finalization.service';
import { PolicyRecoveryInspectionService } from '../../../src/modules/policy-enforcement/policy-recovery-inspection.service';
import { PolicyRecoveryPreflightService } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';
import { PolicyRecoveryVerificationService } from '../../../src/modules/policy-enforcement/policy-recovery-verification.service';
import { PolicyTargetTakeoverService } from '../../../src/modules/policy-enforcement/policy-target-takeover.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';

const OWNED_RULE = '||distraction.test^';
const ACTIVE = ['APPLYING', 'VERIFIED', 'DEGRADED', 'RESTORING', 'UNRESOLVED'];

type Staff = { id: string; cookie: string };
type PrismaClientTx = Parameters<
  Parameters<PrismaClient['$transaction']>[0]
>[0];

/**
 * Class lifecycle against the shared AdGuard target: cancel, end and start
 * never leave or ignore an unrestored restriction, and APPLY only enforces
 * the classroom's pinned profile.
 */
describe('Classroom lifecycle and policy restoration (PostgreSQL, fake AdGuard)', () => {
  const fake = new FakeAdGuardServer();
  let isolated: IsolatedPolicySchema;
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let origin: string;
  let net: Staff;
  let expectedTargetState: 'UNRESOLVED' | null;

  const http = () => request(app.getHttpServer());

  async function signIn(code: 'TCH' | 'NET'): Promise<Staff> {
    const id = await fixtures.createTeacher();
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    const role = await db.role.upsert({
      where: { code },
      update: {},
      create: { code, name: code, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const response = await http()
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ username: user.username, password })
      .expect(200);
    const cookie = response
      .get('Set-Cookie')!
      .find((c) => c.startsWith('staff_access='))!
      .split(';')[0];
    return { id, cookie };
  }

  /** A profile approved for the scope, with one version. */
  async function approvedProfile(scopeId: string) {
    const profile = await db.policyProfile.create({
      data: { name: `lifecycle-${randomUUID()}`, status: 'ACTIVE' },
    });
    const version = await db.policyVersion.create({
      data: {
        profileId: profile.id,
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['distraction.test'],
          allowedDomains: [],
          blockedServices: [],
        },
      },
    });
    await db.policyProfileScope.create({
      data: {
        profileId: profile.id,
        scopeId,
        approvals: { create: { version: { connect: { id: version.id } } } },
      },
    });
    return profile.id;
  }

  /** A class on a new scope; the teacher and the NET operator have grants. */
  async function createClass(options: {
    state: 'CREATED' | 'OPEN';
    restricted: boolean;
  }) {
    const teacher = await signIn('TCH');
    const scopeId = await fixtures.createScope();
    for (const userId of [teacher.id, net.id])
      await db.userScopeGrant.create({
        data: { userId, scopeId, grantedBy: net.id },
      });
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      scopeId,
      issuedAt: new Date(),
      state: options.state,
    });
    const profileId = options.restricted
      ? await approvedProfile(scopeId)
      : null;
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: {
        policyProfileId: profileId,
        openedAt: options.state === 'OPEN' ? new Date() : null,
      },
    });
    return { id: classroom.id, scopeId, profileId, teacher };
  }

  function apply(scopeId: string, classroomSessionId: string, body = {}) {
    return http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', origin)
      .set('Cookie', net.cookie)
      .send({ classroomSessionId, ...body });
  }

  async function applyVerified(scopeId: string, classroomSessionId: string) {
    const response = await apply(scopeId, classroomSessionId).expect(200);
    const { lease } = response.body as PolicyOperationStatusResponse;
    expect(lease.leaseState).toBe('VERIFIED');
    expect(fake.userRules).toContain(OWNED_RULE);
    return lease.id;
  }

  const cancel = (id: string, teacher: Staff) =>
    http()
      .delete(`/api/sessions/${id}`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie);
  const end = (id: string, teacher: Staff) =>
    http()
      .post(`/api/sessions/${id}/end`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie);
  const start = (id: string, teacher: Staff) =>
    http()
      .post(`/api/sessions/${id}/start`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie);

  const editProfile = (id: string, teacher: Staff, policyProfileId: string) =>
    http()
      .patch(`/api/sessions/${id}`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({ policyProfileId });
  const closeMedia = (id: string, teacher: Staff) =>
    http()
      .post(`/api/sessions/${id}/media/close`)
      .set('Origin', origin)
      .set('Cookie', teacher.cookie)
      .send({ operationId: randomUUID() });
  const cancelOperations = (classroomSessionId: string) =>
    db.classOperation.findMany({
      where: { classroomSessionId, action: 'CANCEL_CLASSROOM' },
      select: { operationId: true, progressState: true, resultState: true },
    });
  const auditActions = async (classroomSessionId: string) =>
    (
      await db.auditEvent.findMany({
        where: { classroomSessionId },
        orderBy: { occurredAt: 'asc' },
        select: { action: true },
      })
    ).map((e) => e.action);
  /** An operation in another API process owns the target. */
  const occupyTarget = () =>
    db.policyTargetOwnership.create({
      data: {
        targetKey: ADGUARD_MVP_TARGET,
        ownerToken: randomUUID(),
        state: 'ACTIVE',
      },
    });
  const freeTarget = () => db.policyTargetOwnership.deleteMany();

  /**
   * Holds `sql`'s lock in a transaction of an independent database client
   * until `release` is called.
   */
  async function holdLock(lock: (tx: PrismaClientTx) => Promise<unknown>) {
    const other = new PrismaClient();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = other.$transaction(
      async (tx) => {
        await lock(tx);
        locked();
        await held;
      },
      { timeout: 20_000 },
    );
    await hasLock;
    return {
      release: async () => {
        release();
        await holder.catch(() => undefined);
        await other.$disconnect();
      },
    };
  }
  const tick = (ms = 600) => new Promise((resolve) => setTimeout(resolve, ms));

  const classroomState = async (id: string) =>
    (
      await db.classroomSession.findUniqueOrThrow({
        where: { id },
        select: { classroomState: true },
      })
    ).classroomState;
  const leaseState = async (id: string) =>
    (
      await db.policyLease.findUniqueOrThrow({
        where: { id },
        select: { leaseState: true },
      })
    ).leaseState;
  const targetRows = () =>
    db.policyTargetOwnership.findMany({
      select: { state: true, ownerToken: true, recoveryAttemptId: true },
    });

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

  beforeEach(async () => {
    isolated = new IsolatedPolicySchema();
    await isolated.create();
    expectedTargetState = null;
    fake.reset();
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    process.env.POLICY_MAX_AUTO_RETRIES = '1';
    const client = fake.asClient();
    // Operator recovery checks management authentication first.
    client.verifyManagementAuthentication = jest
      .fn()
      .mockResolvedValue(undefined);
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AdGuardClient)
      .useValue(client)
      .overrideProvider(DNS_RESOLVER_EXECUTOR)
      .useValue(fake.asDnsExecutor())
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    origin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    net = await signIn('NET');
  }, 30_000);

  afterEach(async () => {
    try {
      if (db) {
        // Nothing is left applied or owned unless the test expects recovery.
        expect((await targetRows()).map((row) => row.state)).toEqual(
          expectedTargetState ? [expectedTargetState] : [],
        );
        const active = await db.policyLease.findMany({
          where: { leaseState: { in: ACTIVE } },
          select: { leaseState: true },
        });
        expect(active.map((lease) => lease.leaseState)).toEqual(
          expectedTargetState ? ['UNRESOLVED'] : [],
        );
      }
    } finally {
      await app?.close();
      await isolated?.dispose();
    }
  }, 30_000);

  describe('cancel (H1)', () => {
    it('1. restores and verifies a VERIFIED lease before cancelling a CREATED class', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const leaseId = await applyVerified(cls.scopeId, cls.id);

      await cancel(cls.id, cls.teacher).expect(204);

      expect(await classroomState(cls.id)).toBe('ENDED');
      expect(await leaseState(leaseId)).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(fake.userRules).toContain('@@||school.local^');
      const actions = (
        await db.auditEvent.findMany({
          where: { classroomSessionId: cls.id },
          select: { action: true },
        })
      ).map((e) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'BEGIN_CLASSROOM_CLOSURE',
          'VERIFY_POLICY_RESTORATION',
          'CANCEL_CLASSROOM',
        ]),
      );
    });

    it('2a. cancel during an APPLY write waits for restoration; the APPLY restores its own lease', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const g = gate();
      fake.afterNextSetRules = g.hook;
      const applying = apply(cls.scopeId, cls.id).then((r) => r);
      await g.atHook;

      const pending = await cancel(cls.id, cls.teacher).expect(409);
      expect(pending.body).toMatchObject({ code: 'NETWORK_RESTORE_PENDING' });
      expect(await classroomState(cls.id)).toBe('ENDING');

      g.release();
      const applied = (await applying).body as PolicyOperationStatusResponse;
      expect(applied.lease.leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(await targetRows()).toEqual([]);

      await cancel(cls.id, cls.teacher).expect(204);
      expect(await classroomState(cls.id)).toBe('ENDED');
    });

    it('2b. cancel before APPLY acquires its lease ends the class, and the APPLY is refused', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const g = gate();
      // Paused while reading the baseline: ownership held, no lease yet.
      fake.duringNextRulesRead = g.hook;
      const applying = apply(cls.scopeId, cls.id).then((r) => r);
      await g.atHook;

      await cancel(cls.id, cls.teacher).expect(204);
      expect(await classroomState(cls.id)).toBe('ENDED');

      g.release();
      const refused = await applying;
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'CLASSROOM_ENDED' });
      expect(fake.setRulesCalls).toBe(0);
      expect(await db.policyLease.count()).toBe(0);
    });

    it('2c. cancel waits for the scope lock held by another database client', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const other = new PrismaClient();
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked!: () => void;
      const hasLock = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holder = other.$transaction(
        async (tx) => {
          await tx.$queryRaw`
            SELECT id FROM enforcement_scopes WHERE id = ${cls.scopeId}::uuid FOR UPDATE`;
          locked();
          await held;
        },
        { timeout: 20_000 },
      );
      try {
        await hasLock;
        let done = false;
        const cancelling = cancel(cls.id, cls.teacher).then((r) => {
          done = true;
          return r;
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(done).toBe(false);
        expect(await classroomState(cls.id)).toBe('CREATED');
        release();
        await holder;
        expect((await cancelling).status).toBe(204);
        expect(await classroomState(cls.id)).toBe('ENDED');
      } finally {
        release();
        await holder.catch(() => undefined);
        await other.$disconnect();
      }
    });

    it('10. an ambiguous restore keeps the class ENDING and the lease and target UNRESOLVED', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const leaseId = await applyVerified(cls.scopeId, cls.id);
      // The removal times out; AdGuard may still apply it later.
      let apply!: () => void;
      fake.deferNextSetRules = new Promise<void>((resolve) => {
        apply = resolve;
      });

      const failed = await cancel(cls.id, cls.teacher).expect(409);
      expect(failed.body).toMatchObject({ code: 'NETWORK_RESTORE_UNRESOLVED' });
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect(await leaseState(leaseId)).toBe('UNRESOLVED');
      const [target] = await targetRows();
      expect(target).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: null,
      });

      // Retrying sends nothing more to AdGuard and changes nothing.
      const writes = fake.setRulesCalls;
      const retried = await cancel(cls.id, cls.teacher).expect(409);
      expect(retried.body).toMatchObject({
        code: 'NETWORK_RESTORE_UNRESOLVED',
      });
      expect(fake.setRulesCalls).toBe(writes);
      expect(await targetRows()).toEqual([target]);
      expect(await classroomState(cls.id)).toBe('ENDING');

      // The cancellation stays recorded until recovery restores the lease.
      expect(await cancelOperations(cls.id)).toEqual([
        expect.objectContaining({ resultState: 'PENDING' }),
      ]);

      apply();
      await fake.deferredRulesApplied;
      expectedTargetState = 'UNRESOLVED';
    });
  });

  describe('APPLY uses the pinned profile (H2)', () => {
    it('3. refuses to restrict a running unrestricted class', async () => {
      const cls = await createClass({ state: 'OPEN', restricted: false });
      const other = await approvedProfile(cls.scopeId);

      for (const body of [{}, { policyProfileId: other }]) {
        const refused = await apply(cls.scopeId, cls.id, body).expect(400);
        expect(refused.body).toMatchObject({ code: 'POLICY_PROFILE_REQUIRED' });
      }
      expect(await db.policyLease.count()).toBe(0);
      expect(fake.setRulesCalls).toBe(0);
    });

    it('4. refuses a profile other than the class profile, and accepts the pinned one', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const other = await approvedProfile(cls.scopeId);

      const refused = await apply(cls.scopeId, cls.id, {
        policyProfileId: other,
      }).expect(409);
      expect(refused.body).toMatchObject({ code: 'POLICY_PROFILE_MISMATCH' });
      expect(await db.policyLease.count()).toBe(0);
      expect(fake.setRulesCalls).toBe(0);

      const applied = await apply(cls.scopeId, cls.id, {
        policyProfileId: cls.profileId,
      }).expect(200);
      const { lease } = applied.body as PolicyOperationStatusResponse;
      expect(lease.leaseState).toBe('VERIFIED');
      await cancel(cls.id, cls.teacher).expect(204);
    });
  });

  describe('end (M1, L1)', () => {
    it('5. while another operation owns the target: stays ENDING, sends nothing, retries cleanly', async () => {
      const cls = await createClass({ state: 'OPEN', restricted: true });
      const leaseId = await applyVerified(cls.scopeId, cls.id);
      // An operation running in another API process owns the target.
      const token = randomUUID();
      await db.policyTargetOwnership.create({
        data: {
          targetKey: ADGUARD_MVP_TARGET,
          ownerToken: token,
          state: 'ACTIVE',
        },
      });
      const writes = fake.setRulesCalls;

      const ending = await end(cls.id, cls.teacher).expect(200);
      expect(ending.body).toMatchObject({
        classroomState: 'ENDING',
        networkState: 'VERIFIED',
        mediaClosureUnresolved: false,
      });
      expect(await leaseState(leaseId)).toBe('VERIFIED');
      expect(fake.setRulesCalls).toBe(writes);
      expect(fake.userRules).toContain(OWNED_RULE);
      expect(await targetRows()).toEqual([
        { state: 'ACTIVE', ownerToken: token, recoveryAttemptId: null },
      ]);

      // The other operation finishes and releases; ending again restores.
      await db.policyTargetOwnership.delete({
        where: { targetKey: ADGUARD_MVP_TARGET },
      });
      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({
        classroomState: 'ENDED',
        networkState: 'RESTORED',
      });
      expect(fake.userRules).not.toContain(OWNED_RULE);
    });

    it('6. while APPLY is writing: the APPLY restores before releasing, and ending again completes', async () => {
      const cls = await createClass({ state: 'OPEN', restricted: true });
      const g = gate();
      fake.afterNextSetRules = g.hook;
      const applying = apply(cls.scopeId, cls.id).then((r) => r);
      await g.atHook;

      const ending = await end(cls.id, cls.teacher).expect(200);
      expect(ending.body).toMatchObject({ classroomState: 'ENDING' });

      g.release();
      const applied = (await applying).body as PolicyOperationStatusResponse;
      expect(applied.lease.leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(await targetRows()).toEqual([]);
      expect(await classroomState(cls.id)).toBe('ENDING');

      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({
        classroomState: 'ENDED',
        networkState: 'RESTORED',
      });
    });

    it('7. an interrupted PENDING operation is never treated as restored: quarantined for recovery', async () => {
      const cls = await createClass({ state: 'OPEN', restricted: true });
      const leaseId = await applyVerified(cls.scopeId, cls.id);
      // A restore that crashed before ownership existed left this behind.
      const pending = await db.policyOperation.create({
        data: {
          policyLeaseId: leaseId,
          operationId: `interrupted-${randomUUID()}`,
          action: 'RESTORE',
          requestedState: 'RESTORE_BASELINE',
          resultState: 'PENDING',
        },
      });
      const writes = fake.setRulesCalls;

      const ending = await end(cls.id, cls.teacher).expect(200);
      expect(ending.body).toMatchObject({
        classroomState: 'ENDING',
        networkState: 'RESTORE_FAILED',
      });
      expect(await leaseState(leaseId)).toBe('UNRESOLVED');
      expect(
        await db.policyOperation.findUniqueOrThrow({
          where: { id: pending.id },
        }),
      ).toMatchObject({ resultState: 'UNRESOLVED' });
      expect(fake.setRulesCalls).toBe(writes);
      expect(fake.userRules).toContain(OWNED_RULE);
      expect(await targetRows()).toEqual([
        expect.objectContaining({
          state: 'UNRESOLVED',
          recoveryAttemptId: null,
        }),
      ]);

      // Ending again cannot release the quarantined target.
      await end(cls.id, cls.teacher).expect(200);
      expect(await classroomState(cls.id)).toBe('ENDING');
      expectedTargetState = 'UNRESOLVED';
    });
  });

  describe('unrestricted start on the shared target (M3)', () => {
    it('8 and 9. refuses while another class holds restrictions, opens once they are restored', async () => {
      // CREATED: a manual restore is refused for an OPEN class (D04 item 9).
      const restricted = await createClass({
        state: 'CREATED',
        restricted: true,
      });
      const leaseId = await applyVerified(restricted.scopeId, restricted.id);
      const plain = await createClass({ state: 'CREATED', restricted: false });

      const refused = await start(plain.id, plain.teacher).expect(409);
      expect(refused.body).toMatchObject({
        code: 'NETWORK_RESTRICTIONS_NOT_RESTORED',
      });
      expect(await classroomState(plain.id)).toBe('CREATED');

      await http()
        .post(`/api/scopes/${restricted.scopeId}/restore`)
        .set('Origin', origin)
        .set('Cookie', net.cookie)
        .send({ leaseId })
        .expect(200);
      expect(await leaseState(leaseId)).toBe('RESTORED');

      const opened = await start(plain.id, plain.teacher).expect(200);
      expect(opened.body).toMatchObject({
        classroomState: 'OPEN',
        networkState: 'NO_RESTRICTIONS',
      });
      await cancel(restricted.id, restricted.teacher).expect(204);
    });

    it('8b. refuses while the target is owned or quarantined without a lease', async () => {
      const plain = await createClass({ state: 'CREATED', restricted: false });
      for (const state of ['ACTIVE', 'UNRESOLVED']) {
        await db.policyTargetOwnership.create({
          data: {
            targetKey: ADGUARD_MVP_TARGET,
            ownerToken: randomUUID(),
            state,
          },
        });
        await start(plain.id, plain.teacher).expect(409);
        await db.policyTargetOwnership.deleteMany();
      }
      expect(await classroomState(plain.id)).toBe('CREATED');
      await start(plain.id, plain.teacher).expect(200);
    });
  });

  describe('APPLY on the shared target', () => {
    it('A1. is refused while another unrestricted class is OPEN', async () => {
      await createClass({ state: 'OPEN', restricted: false });
      const cls = await createClass({ state: 'CREATED', restricted: true });

      const refused = await apply(cls.scopeId, cls.id).expect(409);
      expect(refused.body).toMatchObject({ code: 'OTHER_CLASSROOM_OPEN' });
      expect(fake.setRulesCalls).toBe(0);
      expect(await db.policyLease.count()).toBe(0);
      expect(await targetRows()).toEqual([]);
    });

    it('A2 and A3. is refused while another class is ENDING, and succeeds once it is ENDED', async () => {
      const other = await createClass({ state: 'OPEN', restricted: false });
      await db.classroomSession.update({
        where: { id: other.id },
        data: { classroomState: 'ENDING' },
      });
      const cls = await createClass({ state: 'CREATED', restricted: true });

      const refused = await apply(cls.scopeId, cls.id).expect(409);
      expect(refused.body).toMatchObject({ code: 'OTHER_CLASSROOM_OPEN' });
      expect(fake.setRulesCalls).toBe(0);

      const ended = await end(other.id, other.teacher).expect(200);
      expect(ended.body).toMatchObject({ classroomState: 'ENDED' });
      await applyVerified(cls.scopeId, cls.id);
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('A4a. start is refused while an APPLY owns the target, then the APPLY succeeds', async () => {
      const plain = await createClass({ state: 'CREATED', restricted: false });
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const g = gate();
      fake.duringNextRulesRead = g.hook;
      const applying = apply(cls.scopeId, cls.id).then((r) => r);
      await g.atHook;

      const refused = await start(plain.id, plain.teacher).expect(409);
      expect(refused.body).toMatchObject({
        code: 'NETWORK_RESTRICTIONS_NOT_RESTORED',
      });

      g.release();
      expect((await applying).status).toBe(200);
      expect(await classroomState(plain.id)).toBe('CREATED');
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('A4b. start and APPLY waiting on the target lock: exactly one proceeds', async () => {
      const plain = await createClass({ state: 'CREATED', restricted: false });
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const holder = await holdLock(
        (tx) =>
          tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ADGUARD_MVP_TARGET}))::text`,
      );
      let settled = 0;
      const starting = start(plain.id, plain.teacher).then((r) => {
        settled += 1;
        return r;
      });
      const applying = apply(cls.scopeId, cls.id).then((r) => {
        settled += 1;
        return r;
      });
      await tick();
      expect(settled).toBe(0);
      await holder.release();
      const [started, applied] = await Promise.all([starting, applying]);

      const wins = [started.status, applied.status].filter((s) => s === 200);
      expect(wins).toHaveLength(1);
      const opened = (await classroomState(plain.id)) === 'OPEN';
      const leases = await db.policyLease.count({
        where: { leaseState: { in: ACTIVE } },
      });
      // Never an open unrestricted class alongside an applied restriction.
      expect(opened && leases > 0).toBe(false);
      if (applied.status === 200) {
        expect(started.body).toMatchObject({
          code: 'NETWORK_RESTRICTIONS_NOT_RESTORED',
        });
        await cancel(cls.id, cls.teacher).expect(204);
      } else {
        expect(applied.body).toMatchObject({ code: 'OTHER_CLASSROOM_OPEN' });
        expect(fake.setRulesCalls).toBe(0);
      }
    });

    it('A5a and A6. a profile edited during APPLY is refused before any AdGuard write', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const other = await approvedProfile(cls.scopeId);
      const rules = [...fake.userRules];
      const g = gate();
      fake.duringNextRulesRead = g.hook;
      const applying = apply(cls.scopeId, cls.id).then((r) => r);
      await g.atHook;

      await editProfile(cls.id, cls.teacher, other).expect(200);

      g.release();
      const refused = await applying;
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'POLICY_PROFILE_CHANGED' });
      expect(fake.setRulesCalls).toBe(0);
      expect(fake.userRules).toEqual(rules);
      expect(await db.policyLease.count()).toBe(0);
      expect(await targetRows()).toEqual([]);
    });

    it('A5b. a profile edit waits for the scope lock held by another database client', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const other = await approvedProfile(cls.scopeId);
      const holder = await holdLock(
        (tx) =>
          tx.$queryRaw`SELECT id FROM enforcement_scopes WHERE id = ${cls.scopeId}::uuid FOR UPDATE`,
      );
      let done = false;
      const editing = editProfile(cls.id, cls.teacher, other).then((r) => {
        done = true;
        return r;
      });
      await tick();
      expect(done).toBe(false);
      await holder.release();
      expect((await editing).status).toBe(200);
      expect(
        await db.classroomSession.findUniqueOrThrow({
          where: { id: cls.id },
          select: { policyProfileId: true },
        }),
      ).toEqual({ policyProfileId: other });
    });

    it('A5c. the profile cannot change while its lease is active', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const other = await approvedProfile(cls.scopeId);
      const g = gate();
      fake.afterNextSetRules = g.hook;
      const applying = apply(cls.scopeId, cls.id).then((r) => r);
      await g.atHook;

      const refused = await editProfile(cls.id, cls.teacher, other).expect(409);
      expect(refused.body).toMatchObject({ code: 'POLICY_LEASE_ACTIVE' });

      g.release();
      expect((await applying).status).toBe(200);
      await editProfile(cls.id, cls.teacher, other).expect(409);
      await cancel(cls.id, cls.teacher).expect(204);
    });
  });

  describe('cancellation intent', () => {
    it('C7 and C8. a busy target keeps CANCEL_CLASSROOM pending, and End completes it as a cancellation', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const leaseId = await applyVerified(cls.scopeId, cls.id);
      await occupyTarget();

      const pending = await cancel(cls.id, cls.teacher).expect(409);
      expect(pending.body).toMatchObject({ code: 'NETWORK_RESTORE_PENDING' });
      expect(await classroomState(cls.id)).toBe('ENDING');
      const [intent] = await cancelOperations(cls.id);
      expect(intent).toMatchObject({
        progressState: 'STARTED',
        resultState: 'PENDING',
      });

      await freeTarget();
      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({
        classroomState: 'ENDED',
        networkState: 'RESTORED',
      });
      expect(await leaseState(leaseId)).toBe('RESTORED');
      expect(await cancelOperations(cls.id)).toEqual([
        {
          operationId: intent.operationId,
          progressState: 'COMPLETED',
          resultState: 'CONFIRMED',
        },
      ]);
      const actions = await auditActions(cls.id);
      expect(actions).toContain('CANCEL_CLASSROOM');
      expect(actions).not.toContain('END_CLASSROOM');
      expect(
        await db.classOperation.count({
          where: {
            classroomSessionId: cls.id,
            action: 'CLOSE_CLASSROOM_MEDIA',
          },
        }),
      ).toBe(0);
    });

    it('C9. media closure cannot turn a pending cancellation into an end', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      await applyVerified(cls.scopeId, cls.id);
      await occupyTarget();
      await cancel(cls.id, cls.teacher).expect(409);

      const refused = await closeMedia(cls.id, cls.teacher).expect(409);
      expect(refused.body).toMatchObject({
        code: 'CLASSROOM_CANCELLATION_PENDING',
      });
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect(await cancelOperations(cls.id)).toEqual([
        expect.objectContaining({ resultState: 'PENDING' }),
      ]);
      expect(await auditActions(cls.id)).not.toContain('END_CLASSROOM');

      await freeTarget();
      await cancel(cls.id, cls.teacher).expect(204);
      expect(await classroomState(cls.id)).toBe('ENDED');
    });

    it('C10. cancellation retries reuse one operation and record one cancellation', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      await applyVerified(cls.scopeId, cls.id);
      await occupyTarget();

      await cancel(cls.id, cls.teacher).expect(409);
      await cancel(cls.id, cls.teacher).expect(409);
      const [intent, ...extra] = await cancelOperations(cls.id);
      expect(extra).toEqual([]);
      expect(
        (await auditActions(cls.id)).filter(
          (a) => a === 'BEGIN_CLASSROOM_CLOSURE',
        ),
      ).toHaveLength(1);

      await freeTarget();
      await cancel(cls.id, cls.teacher).expect(204);
      await cancel(cls.id, cls.teacher).expect(409);
      expect(await cancelOperations(cls.id)).toEqual([
        {
          operationId: intent.operationId,
          progressState: 'COMPLETED',
          resultState: 'CONFIRMED',
        },
      ]);
      const cancelled = await db.auditEvent.findMany({
        where: { classroomSessionId: cls.id, action: 'CANCEL_CLASSROOM' },
        select: { operationId: true },
      });
      expect(cancelled).toEqual([{ operationId: intent.operationId }]);
    });
  });

  describe('operator recovery of a closing class (B1)', () => {
    const netActor = () => ({ id: net.id, roles: ['NET'] as const });
    const TAKEOVER = {
      reason: 'API host crashed while it owned the target',
      previousWorkersStopped: true,
      adguardStoppedAndRestarted: true,
      workersStoppedBeforeAdguardRestart: true,
      classroomNoLongerRelyingOnPolicy: true,
    };

    /** Full Phase 3–6 recovery, removing the lease's own entries. */
    async function recover(scopeId: string, attemptId: string) {
      const inspection = await app
        .get(PolicyRecoveryInspectionService)
        .inspect(netActor(), scopeId, attemptId);
      for (const finding of inspection.findings)
        await app
          .get(PolicyRecoveryDecisionService)
          .record(netActor(), scopeId, attemptId, finding.id, {
            inspectionRevision: inspection.inspectionRevision,
            decision: 'REMOVE',
            reason: 'ClassroomCast classroom entry',
          });
      const plan = await app
        .get(PolicyRecoveryPreflightService)
        .preflight(
          netActor(),
          scopeId,
          attemptId,
          inspection.inspectionRevision,
        );
      await app
        .get(PolicyRecoveryExecutionService)
        .execute(netActor(), scopeId, attemptId, plan.id);
      await app
        .get(PolicyRecoveryVerificationService)
        .verify(netActor(), scopeId, attemptId, plan.id);
      await app
        .get(PolicyRecoveryFinalizationService)
        .finalize(netActor(), scopeId, attemptId, plan.id);
    }

    it('R1. a pending cancellation survives takeover and recovery, and a cancel retry finishes it', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      const leaseId = await applyVerified(cls.scopeId, cls.id);
      // Recovery runs only on an AdGuard Home scope.
      await db.enforcementScope.update({
        where: { id: cls.scopeId },
        data: { adapterType: 'ADGUARD_HOME' },
      });
      // A worker that crashed while it owned the target.
      const orphan = await occupyTarget();

      await cancel(cls.id, cls.teacher).expect(409);
      const [intent] = await cancelOperations(cls.id);
      expect(intent.resultState).toBe('PENDING');
      expect(await classroomState(cls.id)).toBe('ENDING');

      const result = await app
        .get(PolicyTargetTakeoverService)
        .takeOver(netActor(), cls.scopeId, TAKEOVER);
      expectedTargetState = 'UNRESOLVED';
      expect(result).toMatchObject({
        status: 'INSPECTING',
        targetState: 'UNRESOLVED',
        policyLeaseId: leaseId,
        previousLeaseState: 'VERIFIED',
      });
      const target = await db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      });
      expect(target).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: result.attemptId,
      });
      expect(target.ownerToken).not.toBe(orphan.ownerToken);
      expect(await leaseState(leaseId)).toBe('UNRESOLVED');
      expect(
        (
          await db.auditEvent.findFirstOrThrow({
            where: { action: 'POLICY_TARGET_TAKEN_OVER' },
          })
        ).recoveryDetails,
      ).toMatchObject({
        classroomSessionId: cls.id,
        classroomStateAtTakeover: 'ENDING',
      });
      expect(await cancelOperations(cls.id)).toEqual([intent]);

      // While recovery owns the target, retries send nothing and keep it.
      const writes = fake.setRulesCalls;
      const retried = await cancel(cls.id, cls.teacher).expect(409);
      expect(retried.body).toMatchObject({
        code: 'NETWORK_RESTORE_UNRESOLVED',
      });
      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({ classroomState: 'ENDING' });
      expect(fake.setRulesCalls).toBe(writes);
      expect(
        await db.policyTargetOwnership.findUniqueOrThrow({
          where: { targetKey: ADGUARD_MVP_TARGET },
        }),
      ).toMatchObject({
        state: 'UNRESOLVED',
        recoveryAttemptId: result.attemptId,
      });
      expect(await cancelOperations(cls.id)).toEqual([intent]);

      await recover(cls.scopeId, result.attemptId);
      expectedTargetState = null;
      expect(await targetRows()).toEqual([]);
      expect(await leaseState(leaseId)).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      // Recovery does not finish the class; the cancellation is still pending.
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect(await cancelOperations(cls.id)).toEqual([intent]);

      await cancel(cls.id, cls.teacher).expect(204);
      expect(await classroomState(cls.id)).toBe('ENDED');
      expect(await cancelOperations(cls.id)).toEqual([
        {
          operationId: intent.operationId,
          progressState: 'COMPLETED',
          resultState: 'CONFIRMED',
        },
      ]);
      const closure = await db.auditEvent.findMany({
        where: {
          classroomSessionId: cls.id,
          action: {
            in: [
              'BEGIN_CLASSROOM_CLOSURE',
              'CANCEL_CLASSROOM',
              'END_CLASSROOM',
            ],
          },
        },
        orderBy: { occurredAt: 'asc' },
        select: { action: true, operationId: true },
      });
      expect(closure).toEqual([
        { action: 'BEGIN_CLASSROOM_CLOSURE', operationId: intent.operationId },
        { action: 'CANCEL_CLASSROOM', operationId: intent.operationId },
      ]);
    });

    it('R2. after recovery, End also finishes the pending cancellation as a cancellation', async () => {
      const cls = await createClass({ state: 'CREATED', restricted: true });
      await applyVerified(cls.scopeId, cls.id);
      await db.enforcementScope.update({
        where: { id: cls.scopeId },
        data: { adapterType: 'ADGUARD_HOME' },
      });
      await occupyTarget();
      await cancel(cls.id, cls.teacher).expect(409);
      const [intent] = await cancelOperations(cls.id);
      const result = await app
        .get(PolicyTargetTakeoverService)
        .takeOver(netActor(), cls.scopeId, TAKEOVER);
      await recover(cls.scopeId, result.attemptId);

      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({ classroomState: 'ENDED' });
      expect(await cancelOperations(cls.id)).toEqual([
        expect.objectContaining({
          operationId: intent.operationId,
          resultState: 'CONFIRMED',
        }),
      ]);
      const actions = await auditActions(cls.id);
      expect(actions.filter((a) => a === 'CANCEL_CLASSROOM')).toHaveLength(1);
      expect(actions).not.toContain('END_CLASSROOM');
    });
  });
});
