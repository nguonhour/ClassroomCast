import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import type {
  ClassroomOpenRefusal,
  ClassroomListResponse,
  ClassroomRecord,
  PolicyOperationStatusResponse,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomManagementService } from '../../../src/modules/classroom/classroom-management.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PolicyLeaseService } from '../../../src/modules/policy-enforcement/policy-lease.service';
import { PolicyRecoveryDecisionService } from '../../../src/modules/policy-enforcement/policy-recovery-decision.service';
import { PolicyRecoveryExecutionService } from '../../../src/modules/policy-enforcement/policy-recovery-execution.service';
import { PolicyRecoveryFinalizationService } from '../../../src/modules/policy-enforcement/policy-recovery-finalization.service';
import { PolicyRecoveryInspectionService } from '../../../src/modules/policy-enforcement/policy-recovery-inspection.service';
import { PolicyRecoveryPreflightService } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';
import { PolicyRecoveryVerificationService } from '../../../src/modules/policy-enforcement/policy-recovery-verification.service';
import { PolicyRecoveryService } from '../../../src/modules/policy-enforcement/policy-recovery.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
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
 * D04 opening gate and the guards that keep an OPEN classroom's restrictions
 * in place (implementation plan, sections 4, 5 and 8). Teacher-triggered
 * APPLY is not enabled (S0, S6), so a NET operator applies with a known
 * operation ID and the gate is called the way the future Start will call it.
 */
describe('D04 opening gate and OPEN-classroom guards (PostgreSQL, fake AdGuard)', () => {
  const fake = new FakeAdGuardServer();
  let isolated: IsolatedPolicySchema;
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let origin: string;
  let net: Staff;
  let expectedTargetState: 'UNRESOLVED' | null;

  const http = () => request(app.getHttpServer());
  const gateService = () => app.get(ClassroomManagementService);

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

  async function approveVersion(
    profileId: string,
    scopeId: string,
    versionNumber: number,
  ) {
    const version = await db.policyVersion.create({
      data: {
        profileId,
        versionNumber,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['distraction.test'],
          allowedDomains: [],
          blockedServices: [],
        },
      },
    });
    await db.policyProfileScope.upsert({
      where: { profileId_scopeId: { profileId, scopeId } },
      update: {},
      create: { profileId, scopeId },
    });
    await db.policyVersionApproval.create({
      data: { profileId, scopeId, versionId: version.id },
    });
    return version.id;
  }

  /** A CREATED restricted class on a new scope; teacher and NET have grants. */
  async function createClass() {
    const teacher = await signIn('TCH');
    const scopeId = await fixtures.createScope();
    await db.enforcementScope.update({
      where: { id: scopeId },
      data: { adapterType: 'ADGUARD_HOME' },
    });
    for (const userId of [teacher.id, net.id])
      await db.userScopeGrant.create({
        data: { userId, scopeId, grantedBy: net.id },
      });
    const classroom = await fixtures.createClassroom({
      teacherId: teacher.id,
      scopeId,
      issuedAt: new Date(),
      state: 'CREATED',
    });
    const profile = await db.policyProfile.create({
      data: { name: `gate-${randomUUID()}`, status: 'ACTIVE' },
    });
    await approveVersion(profile.id, scopeId, 1);
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { policyProfileId: profile.id, openedAt: null },
    });
    return { id: classroom.id, scopeId, profileId: profile.id, teacher };
  }

  /** NET applies with a known operation ID, as teacher Start will. */
  async function applyVerified(cls: { id: string; scopeId: string }) {
    const operationId = `class-start-${randomUUID()}`;
    const response = await http()
      .post(`/api/scopes/${cls.scopeId}/policy-operations`)
      .set('Origin', origin)
      .set('Cookie', net.cookie)
      .send({ classroomSessionId: cls.id, operationId })
      .expect(200);
    const { lease } = response.body as PolicyOperationStatusResponse;
    expect(lease.leaseState).toBe('VERIFIED');
    expect(fake.userRules).toContain(OWNED_RULE);
    return { leaseId: lease.id, operationId };
  }

  /** A class opened through the gate on its own verified lease. */
  async function openClass() {
    const cls = await createClass();
    const applied = await applyVerified(cls);
    await gateService().openRestrictedClassroom(
      cls.teacher.id,
      cls.id,
      applied.operationId,
    );
    expect(await classroomState(cls.id)).toBe('OPEN');
    return { ...cls, ...applied };
  }

  /** The gate's refusal body; the call must be refused. */
  async function refusal(
    cls: { id: string; teacher: Staff },
    operationId: string,
  ): Promise<ClassroomOpenRefusal> {
    try {
      await gateService().openRestrictedClassroom(
        cls.teacher.id,
        cls.id,
        operationId,
      );
    } catch (error) {
      return (error as { getResponse(): ClassroomOpenRefusal }).getResponse();
    }
    throw new Error('the opening gate did not refuse');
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
  const detail = async (id: string, teacher: Staff) =>
    (
      await http()
        .get(`/api/sessions/${id}`)
        .set('Origin', origin)
        .set('Cookie', teacher.cookie)
        .expect(200)
    ).body as ClassroomRecord;
  const manualRestore = (scopeId: string, body: object = {}) =>
    http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', origin)
      .set('Cookie', net.cookie)
      .send(body);
  const reconcile = (scopeId: string) =>
    http()
      .post(`/api/scopes/${scopeId}/reconcile`)
      .set('Origin', origin)
      .set('Cookie', net.cookie)
      .send({});
  const scopeStatus = async (scopeId: string) =>
    (
      await http()
        .get(`/api/scopes/${scopeId}/status`)
        .set('Origin', origin)
        .set('Cookie', net.cookie)
        .expect(200)
    ).body as ScopePolicyStatusResponse;

  const classroomState = async (id: string) =>
    (
      await db.classroomSession.findUniqueOrThrow({
        where: { id },
        select: { classroomState: true },
      })
    ).classroomState;
  const setClassroomState = (id: string, classroomState: string) =>
    db.classroomSession.update({ where: { id }, data: { classroomState } });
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
  const startAudits = async (classroomSessionId: string) =>
    db.auditEvent.count({
      where: { classroomSessionId, action: 'START_CLASSROOM' },
    });
  const occupyTarget = () =>
    db.policyTargetOwnership.create({
      data: {
        targetKey: ADGUARD_MVP_TARGET,
        ownerToken: randomUUID(),
        state: 'ACTIVE',
      },
    });

  /** Holds a lock in another client's transaction until released. */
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

  beforeEach(async () => {
    isolated = new IsolatedPolicySchema();
    await isolated.create();
    expectedTargetState = null;
    fake.reset();
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    process.env.POLICY_MAX_AUTO_RETRIES = '1';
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

  describe('restricted Start stays disabled (S0, S6)', () => {
    it('G0. refuses a restricted class through the API, even with a verified lease, and writes nothing', async () => {
      const cls = await createClass();
      const writes = fake.setRulesCalls;
      await start(cls.id, cls.teacher).expect(409);
      expect(fake.setRulesCalls).toBe(writes);
      expect(await db.policyLease.count()).toBe(0);

      await applyVerified(cls);
      const applied = fake.setRulesCalls;
      await start(cls.id, cls.teacher).expect(409);
      expect(fake.setRulesCalls).toBe(applied);
      expect(await classroomState(cls.id)).toBe('CREATED');
      expect(await startAudits(cls.id)).toBe(0);

      await cancel(cls.id, cls.teacher).expect(204);
    });
  });

  describe('opening gate (plan section 5)', () => {
    it('G1 and 34. opens on the lease this APPLY verified; End restores before ENDED', async () => {
      const cls = await openClass();
      expect(await startAudits(cls.id)).toBe(1);
      expect(await leaseState(cls.leaseId)).toBe('VERIFIED');
      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        classroomState: 'OPEN',
        networkState: 'VERIFIED',
        restrictionsActive: true,
        requiredAction: null,
        leaseExpired: false,
      });

      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({ classroomState: 'ENDED' });
      expect(await leaseState(cls.leaseId)).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
    });

    it('G2. refuses a second opening: the class is no longer CREATED', async () => {
      const cls = await openClass();
      const body = await refusal(cls, cls.operationId);
      expect(body).toMatchObject({
        code: 'CLASSROOM_OPEN_REFUSED',
        reason: 'CLASSROOM_STATE_CHANGED',
        classroomState: 'OPEN',
        requiredAction: null,
      });
      expect(await startAudits(cls.id)).toBe(1);
      await end(cls.id, cls.teacher).expect(200);
    });

    it('G3. refuses without a lease and with a lease another operation verified', async () => {
      const cls = await createClass();
      expect(await refusal(cls, 'class-start-none')).toMatchObject({
        reason: 'LEASE_NOT_VERIFIED',
        restrictionsActive: false,
        requiredAction: null,
      });
      const applied = await applyVerified(cls);
      expect(await refusal(cls, 'class-start-other')).toMatchObject({
        reason: 'VERIFICATION_NOT_CURRENT',
        restrictionsActive: true,
        requiredAction: 'CANCEL_TO_RESTORE',
      });
      expect(await classroomState(cls.id)).toBe('CREATED');
      expect(await leaseState(applied.leaseId)).toBe('VERIFIED');
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('G4. refuses a DEGRADED lease and tells the teacher to cancel', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      await db.policyLease.update({
        where: { id: applied.leaseId },
        data: { leaseState: 'DEGRADED' },
      });
      // Restrictions are reported active only when verified; the rules may
      // still be there, so the teacher is still told to cancel.
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'LEASE_NOT_VERIFIED',
        classroomState: 'CREATED',
        networkState: 'CHECK_FAILED',
        restrictionStatus: 'NOT_VERIFIED',
        restorationRequired: true,
        restrictionsActive: false,
        requiredAction: 'CANCEL_TO_RESTORE',
      });
      await cancel(cls.id, cls.teacher).expect(204);
      expect(await classroomState(cls.id)).toBe('ENDED');
    });

    it('G5. refuses while the target is owned by an operation or recovery', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      await occupyTarget();
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'TARGET_OWNED',
      });
      await db.policyTargetOwnership.deleteMany();
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('G6. refuses when the approved version changed after APPLY', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      await approveVersion(cls.profileId, cls.scopeId, 2);
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'PROFILE_CHANGED',
      });
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('G7 and 29. refuses a lease with less than the minimum time left', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      await db.policyLease.update({
        where: { id: applied.leaseId },
        data: { expiresAt: new Date(Date.now() + 5 * 60_000) },
      });
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'LEASE_EXPIRING',
      });
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('G8. refuses while another classroom is OPEN or ENDING', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      const otherTeacher = await signIn('TCH');
      const other = await fixtures.createClassroom({
        teacherId: otherTeacher.id,
        scopeId: await fixtures.createScope(),
        issuedAt: new Date(),
        state: 'CREATED',
      });
      for (const state of ['OPEN', 'ENDING']) {
        await setClassroomState(other.id, state);
        expect(await refusal(cls, applied.operationId)).toMatchObject({
          reason: 'OTHER_CLASSROOM_OPEN',
        });
      }
      await setClassroomState(other.id, 'ENDED');
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('G9. refuses an expired joining code, a revoked grant and a revoked teacher role', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);

      await db.classroomSession.update({
        where: { id: cls.id },
        data: { joinCodeExpiresAt: new Date(Date.now() - 1000) },
      });
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'JOIN_CODE_EXPIRED',
      });
      await db.classroomSession.update({
        where: { id: cls.id },
        data: { joinCodeExpiresAt: new Date(Date.now() + 3_600_000) },
      });

      await db.userScopeGrant.updateMany({
        where: { userId: cls.teacher.id, scopeId: cls.scopeId },
        data: { revokedAt: new Date(), revokedBy: net.id },
      });
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'SCOPE_ACCESS_DENIED',
      });
      await db.userScopeGrant.create({
        data: {
          userId: cls.teacher.id,
          scopeId: cls.scopeId,
          grantedBy: net.id,
        },
      });

      await db.userRole.updateMany({
        where: { userId: cls.teacher.id },
        data: { revokedAt: new Date(), revokedBy: net.id },
      });
      expect(await refusal(cls, applied.operationId)).toMatchObject({
        reason: 'ACCESS_DENIED',
      });
      expect(await classroomState(cls.id)).toBe('CREATED');
      expect(await startAudits(cls.id)).toBe(0);

      // Cleanup through NET: the teacher can no longer sign in as TCH.
      await manualRestore(cls.scopeId).expect(200);
      expect(await leaseState(applied.leaseId)).toBe('RESTORED');
    });

    it('10, 11 and 12. after a refused opening the record says restrictions stay until Cancel; Cancel restores', async () => {
      const cls = await createClass();
      await applyVerified(cls);
      await db.classroomSession.update({
        where: { id: cls.id },
        data: { joinCodeExpiresAt: new Date(Date.now() - 1000) },
      });
      expect(await refusal(cls, randomUUID())).toMatchObject({
        classroomState: 'CREATED',
        networkState: 'VERIFIED',
        restrictionsActive: true,
        requiredAction: 'CANCEL_TO_RESTORE',
      });

      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        classroomState: 'CREATED',
        restrictionsActive: true,
        requiredAction: 'CANCEL_TO_RESTORE',
      });
      const list = await http()
        .get('/api/sessions')
        .set('Origin', origin)
        .set('Cookie', cls.teacher.cookie)
        .expect(200);
      expect(
        (list.body as ClassroomListResponse).sessions.find(
          (c) => c.id === cls.id,
        ),
      ).toMatchObject({
        restrictionsActive: true,
        requiredAction: 'CANCEL_TO_RESTORE',
      });

      await cancel(cls.id, cls.teacher).expect(204);
      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        classroomState: 'ENDED',
        restrictionsActive: false,
        requiredAction: null,
      });
      expect(fake.userRules).not.toContain(OWNED_RULE);
    });
  });

  describe('manual RESTORE and RECONCILE never remove an OPEN class’s restrictions (item 9)', () => {
    it('22. manual RESTORE is refused with and without leaseId; nothing is written; the target is released', async () => {
      const cls = await openClass();
      const writes = fake.setRulesCalls;
      for (const body of [{}, { leaseId: cls.leaseId }]) {
        const refused = await manualRestore(cls.scopeId, body).expect(409);
        expect(refused.body).toMatchObject({ code: 'CLASSROOM_OPEN' });
      }
      expect(fake.setRulesCalls).toBe(writes);
      expect(fake.userRules).toContain(OWNED_RULE);
      expect(await leaseState(cls.leaseId)).toBe('VERIFIED');
      expect(await targetRows()).toEqual([]);
      expect(await classroomState(cls.id)).toBe('OPEN');

      await end(cls.id, cls.teacher).expect(200);
      expect(await leaseState(cls.leaseId)).toBe('RESTORED');
    });

    it('23. manual RESTORE of a CREATED class’s lease is unchanged', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      await manualRestore(cls.scopeId, { leaseId: applied.leaseId }).expect(
        200,
      );
      expect(await leaseState(applied.leaseId)).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('24. a restoring RECONCILE is refused for an OPEN class; reconciling a failed APPLY is allowed', async () => {
      const cls = await openClass();
      // A failed RESTORE in the lease's history puts reconciliation on the
      // restore path.
      const failedRestore = await db.policyOperation.create({
        data: {
          policyLeaseId: cls.leaseId,
          operationId: `restore-${randomUUID()}`,
          requestFingerprint: 'test',
          action: 'RESTORE',
          requestedState: 'RESTORE_BASELINE',
          resultState: 'FAILED',
          retryCount: 0,
          completedAt: new Date(),
        },
      });
      const writes = fake.setRulesCalls;
      const refused = await reconcile(cls.scopeId).expect(409);
      expect(refused.body).toMatchObject({ code: 'CLASSROOM_OPEN' });
      expect(fake.setRulesCalls).toBe(writes);
      expect(await targetRows()).toEqual([]);
      await db.policyOperation.delete({ where: { id: failedRestore.id } });

      // A DEGRADED lease of an open class is reconciled by applying again.
      await db.policyLease.update({
        where: { id: cls.leaseId },
        data: { leaseState: 'DEGRADED' },
      });
      const reconciled = await reconcile(cls.scopeId).expect(200);
      expect(
        (reconciled.body as PolicyOperationStatusResponse).operation.action,
      ).toBe('RECONCILE_APPLY');
      expect(fake.userRules).toContain(OWNED_RULE);
      expect(await classroomState(cls.id)).toBe('OPEN');

      await end(cls.id, cls.teacher).expect(200);
      expect(await leaseState(cls.leaseId)).toBe('RESTORED');
    });

    it('28. the opening gate and a manual RESTORE racing on one lease: never both', async () => {
      const cls = await createClass();
      const applied = await applyVerified(cls);
      const scopeLock = await holdLock(
        (tx) =>
          tx.$queryRaw`SELECT id FROM enforcement_scopes WHERE id = ${cls.scopeId}::uuid FOR UPDATE`,
      );
      const restoring = manualRestore(cls.scopeId, {
        leaseId: applied.leaseId,
      }).then((r) => r);
      await tick();
      const opening = gateService()
        .openRestrictedClassroom(cls.teacher.id, cls.id, applied.operationId)
        .then(
          () => 'OPENED' as const,
          (error: { getResponse(): ClassroomOpenRefusal }) =>
            error.getResponse().reason,
        );
      await tick();
      await scopeLock.release();
      const [restored, opened] = await Promise.all([restoring, opening]);

      const state = await classroomState(cls.id);
      const lease = await leaseState(applied.leaseId);
      if (opened === 'OPENED') {
        expect(restored.status).toBe(409);
        expect(restored.body).toMatchObject({ code: 'CLASSROOM_OPEN' });
        expect(state).toBe('OPEN');
        expect(lease).toBe('VERIFIED');
        await end(cls.id, cls.teacher).expect(200);
      } else {
        expect(restored.status).toBe(200);
        expect(['TARGET_OWNED', 'LEASE_NOT_VERIFIED']).toContain(opened);
        expect(state).toBe('CREATED');
        expect(lease).toBe('RESTORED');
        await cancel(cls.id, cls.teacher).expect(204);
      }
    });
  });

  describe('operator recovery never removes an OPEN class’s restrictions', () => {
    const netActor = () => ({ id: net.id, roles: ['NET'] as const });
    const ATTESTATIONS = {
      previousWorkersStopped: true,
      adguardStoppedAndRestarted: true,
    };

    /**
     * An OPEN class whose lease is UNRESOLVED with a quarantined target: the
     * state the startup check leaves after an interrupted operation. Set
     * directly (fixture only). The realistic cause, an interrupted
     * RECONCILE_APPLY, cannot be recovered today: preflight accepts only
     * APPLY and RESTORE evidence (existing behaviour, reported separately).
     */
    async function openClassWithUnresolvedLease() {
      const cls = await openClass();
      await db.policyLease.update({
        where: { id: cls.leaseId },
        data: { leaseState: 'UNRESOLVED' },
      });
      await db.policyTargetOwnership.create({
        data: {
          targetKey: ADGUARD_MVP_TARGET,
          ownerToken: randomUUID(),
          state: 'UNRESOLVED',
        },
      });
      expectedTargetState = 'UNRESOLVED';
      expect(await leaseState(cls.leaseId)).toBe('UNRESOLVED');
      expect(await targetRows()).toEqual([
        expect.objectContaining({
          state: 'UNRESOLVED',
          recoveryAttemptId: null,
        }),
      ]);
      expect(await classroomState(cls.id)).toBe('OPEN');
      return cls;
    }

    it('25 and 27. initiation is refused while the class is OPEN; after End, recovery restores and the class ends', async () => {
      const cls = await openClassWithUnresolvedLease();
      const before = await targetRows();

      await expect(
        app
          .get(PolicyRecoveryService)
          .initiate(netActor(), cls.scopeId, ATTESTATIONS),
      ).rejects.toMatchObject({
        response: { code: 'RECOVERY_CLASSROOM_OPEN' },
      });
      expect(await db.policyRecoveryAttempt.count()).toBe(0);
      expect(await targetRows()).toEqual(before);
      expect(
        await db.auditEvent.count({
          where: { action: 'RECOVERY_INITIATION_REJECTED' },
        }),
      ).toBe(1);
      expect(fake.userRules).toContain(OWNED_RULE);

      // The teacher ends the class: its restore finds the target UNRESOLVED.
      const ending = await end(cls.id, cls.teacher).expect(200);
      expect(ending.body).toMatchObject({ classroomState: 'ENDING' });

      const attempt = await app
        .get(PolicyRecoveryService)
        .initiate(netActor(), cls.scopeId, ATTESTATIONS);
      await recover(cls.scopeId, attempt.attemptId);
      expectedTargetState = null;
      expect(await leaseState(cls.leaseId)).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);

      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({ classroomState: 'ENDED' });
    });

    it('26. preflight, execution, verification and finalization each refuse while the class is OPEN', async () => {
      const cls = await openClassWithUnresolvedLease();
      await end(cls.id, cls.teacher).expect(200);
      const { attemptId } = await app
        .get(PolicyRecoveryService)
        .initiate(netActor(), cls.scopeId, ATTESTATIONS);

      const inspection = await app
        .get(PolicyRecoveryInspectionService)
        .inspect(netActor(), cls.scopeId, attemptId);
      for (const finding of inspection.findings)
        await app
          .get(PolicyRecoveryDecisionService)
          .record(netActor(), cls.scopeId, attemptId, finding.id, {
            inspectionRevision: inspection.inspectionRevision,
            decision: 'REMOVE',
            reason: 'ClassroomCast classroom entry',
          });

      // Each step is tried with the class forced OPEN (fixture only), then
      // runs once the class is ENDING again.
      async function refusedWhileOpen<T>(
        step: () => Promise<T>,
        rejection: string,
      ): Promise<T> {
        const writes = fake.setRulesCalls;
        await setClassroomState(cls.id, 'OPEN');
        await expect(step()).rejects.toMatchObject({
          response: { code: 'RECOVERY_CLASSROOM_OPEN' },
        });
        expect(fake.setRulesCalls).toBe(writes);
        expect(
          await db.auditEvent.count({ where: { action: rejection } }),
        ).toBe(1);
        await setClassroomState(cls.id, 'ENDING');
        return step();
      }

      const plan = await refusedWhileOpen(
        () =>
          app
            .get(PolicyRecoveryPreflightService)
            .preflight(
              netActor(),
              cls.scopeId,
              attemptId,
              inspection.inspectionRevision,
            ),
        'RECOVERY_PREFLIGHT_REJECTED',
      );
      await refusedWhileOpen(
        () =>
          app
            .get(PolicyRecoveryExecutionService)
            .execute(netActor(), cls.scopeId, attemptId, plan.id),
        'RECOVERY_EXECUTION_REJECTED',
      );
      await refusedWhileOpen(
        () =>
          app
            .get(PolicyRecoveryVerificationService)
            .verify(netActor(), cls.scopeId, attemptId, plan.id),
        'RECOVERY_VERIFICATION_REJECTED',
      );
      expect(await leaseState(cls.leaseId)).toBe('UNRESOLVED');
      await refusedWhileOpen(
        () =>
          app
            .get(PolicyRecoveryFinalizationService)
            .finalize(netActor(), cls.scopeId, attemptId, plan.id),
        'RECOVERY_FINALIZATION_REJECTED',
      );
      expectedTargetState = null;
      expect(await leaseState(cls.leaseId)).toBe('RESTORED');
      await end(cls.id, cls.teacher).expect(200);
      expect(await classroomState(cls.id)).toBe('ENDED');
    });

    /** Phase 3–6 recovery, removing the lease's own entries. */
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
  });

  describe('lease expiry while a class is OPEN (plan section 8)', () => {
    it('30, 31 and 32. restrictions stay past expiresAt, the flag is reported, startup leaves them, End restores', async () => {
      const cls = await openClass();
      await db.policyLease.update({
        where: { id: cls.leaseId },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      const writes = fake.setRulesCalls;

      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        classroomState: 'OPEN',
        restrictionsActive: true,
        leaseExpired: true,
      });
      expect(await scopeStatus(cls.scopeId)).toMatchObject({
        leaseExpired: true,
      });

      // The startup check does not treat an expired lease as interrupted.
      await app.get(PolicyLeaseService).onApplicationBootstrap();
      expect(await leaseState(cls.leaseId)).toBe('VERIFIED');
      expect(await targetRows()).toEqual([]);

      // Manual restore is still refused, and nothing was written.
      await manualRestore(cls.scopeId).expect(409);
      expect(fake.setRulesCalls).toBe(writes);
      expect(fake.userRules).toContain(OWNED_RULE);

      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({ classroomState: 'ENDED' });
      expect(await leaseState(cls.leaseId)).toBe('RESTORED');
      expect(await scopeStatus(cls.scopeId)).toMatchObject({
        leaseExpired: false,
      });
    });
  });
});
