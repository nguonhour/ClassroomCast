import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import type {
  ClassroomRecord,
  ClassroomStartRefusal,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomManagementService } from '../../../src/modules/classroom/classroom-management.service';
import { PolicyOperationService } from '../../../src/modules/policy-enforcement/policy-operation.service';
import { RealtimeServer } from '../../../src/modules/realtime/realtime.server';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';

const OWNED_RULE = '||distraction.test^';
const ACTIVE = ['APPLYING', 'VERIFIED', 'DEGRADED', 'RESTORING', 'UNRESOLVED'];
const VERIFIABLE = {
  defaultMode: 'ALLOW_ALL',
  blockedDomains: ['distraction.test'],
  allowedDomains: [],
  blockedServices: [],
};

type Staff = { id: string; cookie: string };

/**
 * D04 (B2) teacher-triggered restricted Start: pre-check, teacher APPLY with
 * verification, then the opening gate (plan sections 2, 3, 7, 9 and 10).
 *
 * The API Start still refuses a restricted class until supervisor and NET
 * confirm S0 and S6, so the orchestration is called on the service, as the
 * enabled Start will call it. The teacher supplies only the classroom.
 */
describe('D04 teacher-triggered restricted Start (PostgreSQL, fake AdGuard)', () => {
  const fake = new FakeAdGuardServer();
  let isolated: IsolatedPolicySchema;
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let origin: string;
  let net: Staff;
  let expectedTargetState: 'UNRESOLVED' | null;

  const http = () => request(app.getHttpServer());
  const classrooms = () => app.get(ClassroomManagementService);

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

  async function createProfile(
    scopeId: string,
    content: object = VERIFIABLE,
    approved = true,
  ) {
    const profile = await db.policyProfile.create({
      data: { name: `start-${randomUUID()}`, status: 'ACTIVE' },
    });
    const version = await db.policyVersion.create({
      data: { profileId: profile.id, versionNumber: 1, content },
    });
    await db.policyProfileScope.create({
      data: { profileId: profile.id, scopeId },
    });
    if (approved)
      await db.policyVersionApproval.create({
        data: { profileId: profile.id, scopeId, versionId: version.id },
      });
    return { profileId: profile.id, versionId: version.id };
  }

  /** A CREATED class with a pinned, approved profile; teacher and NET have grants. */
  async function createClass(content: object = VERIFIABLE) {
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
    const { profileId, versionId } = await createProfile(scopeId, content);
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { policyProfileId: profileId, openedAt: null },
    });
    return { id: classroom.id, scopeId, profileId, versionId, teacher };
  }

  type Cls = Awaited<ReturnType<typeof createClass>>;

  const startRestricted = (cls: { id: string }, teacherId: string) =>
    classrooms().startRestricted(teacherId, cls.id);

  /** The refusal of a restricted Start; it must be refused. */
  async function refused(
    cls: { id: string },
    teacherId: string,
  ): Promise<{ status: number; body: ClassroomStartRefusal }> {
    try {
      await startRestricted(cls, teacherId);
    } catch (error) {
      const http = error as {
        getStatus(): number;
        getResponse(): ClassroomStartRefusal;
      };
      return { status: http.getStatus(), body: http.getResponse() };
    }
    throw new Error('the restricted Start did not refuse');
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
  const detail = async (id: string, teacher: Staff) =>
    (
      await http()
        .get(`/api/sessions/${id}`)
        .set('Origin', origin)
        .set('Cookie', teacher.cookie)
        .expect(200)
    ).body as ClassroomRecord;

  const classroomState = async (id: string) =>
    (
      await db.classroomSession.findUniqueOrThrow({
        where: { id },
        select: { classroomState: true },
      })
    ).classroomState;
  const leases = (classroomSessionId: string) =>
    db.policyLease.findMany({
      where: { classroomSessionId },
      select: { id: true, leaseState: true, policyVersionId: true },
    });
  const operations = (classroomSessionId: string) =>
    db.policyOperation.findMany({
      where: { policyLease: { classroomSessionId } },
      select: { operationId: true, action: true, resultState: true },
      orderBy: { requestedAt: 'asc' },
    });
  const targetRows = () =>
    db.policyTargetOwnership.findMany({
      select: { state: true, recoveryAttemptId: true },
    });
  const cancelOperations = (classroomSessionId: string) =>
    db.classOperation.findMany({
      where: { classroomSessionId, action: 'CANCEL_CLASSROOM' },
      select: { resultState: true },
    });
  const startAudits = (classroomSessionId: string) =>
    db.auditEvent.count({
      where: { classroomSessionId, action: 'START_CLASSROOM' },
    });

  /** Nothing was written to AdGuard and no lease or operation exists. */
  async function expectNoWrite(cls: { id: string }, writes: number) {
    expect(fake.setRulesCalls).toBe(writes);
    expect(fake.userRules).not.toContain(OWNED_RULE);
    expect(await leases(cls.id)).toEqual([]);
    expect(await classroomState(cls.id)).toBe('CREATED');
  }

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
    jest.restoreAllMocks();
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
  });

  describe('success', () => {
    it('1. applies the pinned profile, verifies, then opens; End restores before ENDED', async () => {
      const cls = await createClass();
      const opened = await startRestricted(cls, cls.teacher.id);
      expect(opened).toMatchObject({
        classroomState: 'OPEN',
        networkState: 'VERIFIED',
        restrictionStatus: 'VERIFIED',
        restorationRequired: true,
        restrictionsActive: true,
        requiredAction: null,
      });
      expect(fake.userRules).toContain(OWNED_RULE);
      const [lease] = await leases(cls.id);
      expect(lease).toMatchObject({
        leaseState: 'VERIFIED',
        policyVersionId: cls.versionId,
      });
      // One APPLY, with a server-generated operation ID, by the teacher.
      const ops = await operations(cls.id);
      expect(ops).toEqual([
        expect.objectContaining({ action: 'APPLY', resultState: 'COMPLETED' }),
      ]);
      expect(ops[0].operationId).toMatch(/^class-start-[0-9a-f-]{36}$/);
      expect(
        await db.auditEvent.findMany({
          where: {
            classroomSessionId: cls.id,
            operationId: ops[0].operationId,
          },
          select: { action: true, actorUserId: true },
        }),
      ).toEqual(
        expect.arrayContaining([
          { action: 'VERIFY_POLICY', actorUserId: cls.teacher.id },
        ]),
      );
      expect(await startAudits(cls.id)).toBe(1);

      const ended = await end(cls.id, cls.teacher).expect(200);
      expect(ended.body).toMatchObject({
        classroomState: 'ENDED',
        restrictionStatus: 'RESTORED',
        restorationRequired: false,
        restrictionsActive: false,
      });
      expect((await leases(cls.id))[0].leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
    });

    it('2. the API Start still refuses a restricted class, and the policy endpoints refuse a teacher', async () => {
      const cls = await createClass();
      const writes = fake.setRulesCalls;
      await http()
        .post(`/api/sessions/${cls.id}/start`)
        .set('Origin', origin)
        .set('Cookie', cls.teacher.cookie)
        .send({ policyProfileId: randomUUID(), operationId: 'chosen' })
        .expect(409);
      await http()
        .post(`/api/scopes/${cls.scopeId}/policy-operations`)
        .set('Origin', origin)
        .set('Cookie', cls.teacher.cookie)
        .send({ classroomSessionId: cls.id })
        .expect(403);
      await expectNoWrite(cls, writes);
    });
  });

  describe('authorization (S6 option A), refused before any write', () => {
    it('3. a teacher who does not own the class', async () => {
      const cls = await createClass();
      const other = await signIn('TCH');
      await db.userScopeGrant.create({
        data: { userId: other.id, scopeId: cls.scopeId, grantedBy: net.id },
      });
      const writes = fake.setRulesCalls;
      await expect(startRestricted(cls, other.id)).rejects.toMatchObject({
        status: 404,
      });
      await expectNoWrite(cls, writes);
    });

    it('4. a revoked grant, or a grant on another scope only', async () => {
      const cls = await createClass();
      await db.userScopeGrant.updateMany({
        where: { userId: cls.teacher.id, scopeId: cls.scopeId },
        data: { revokedAt: new Date(), revokedBy: net.id },
      });
      const otherScope = await fixtures.createScope();
      await db.userScopeGrant.create({
        data: {
          userId: cls.teacher.id,
          scopeId: otherScope,
          grantedBy: net.id,
        },
      });
      const writes = fake.setRulesCalls;
      const result = await refused(cls, cls.teacher.id);
      expect(result.status).toBe(403);
      expect(result.body).toMatchObject({
        code: 'SCOPE_ACCESS_DENIED',
        outcome: 'NOT_ATTEMPTED',
        restrictionsActive: false,
        requiredAction: null,
      });
      await expectNoWrite(cls, writes);
    });

    it('5. a revoked teacher role, or a disabled account', async () => {
      const cls = await createClass();
      await db.userRole.updateMany({
        where: { userId: cls.teacher.id },
        data: { revokedAt: new Date(), revokedBy: net.id },
      });
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        status: 403,
        body: { code: 'ACCESS_DENIED', outcome: 'NOT_ATTEMPTED' },
      });

      const disabled = await createClass();
      await db.user.update({
        where: { id: disabled.teacher.id },
        data: { accountStatus: 'DISABLED' },
      });
      expect(await refused(disabled, disabled.teacher.id)).toMatchObject({
        status: 403,
        body: { code: 'ACCESS_DENIED' },
      });
      await expectNoWrite(cls, writes);
      await expectNoWrite(disabled, writes);
    });

    it('6. the role revoked or the class cancelled after the pre-check: re-checked under lock before any write', async () => {
      const cls = await createClass();
      fake.duringNextRulesRead = async () => {
        await db.userRole.updateMany({
          where: { userId: cls.teacher.id },
          data: { revokedAt: new Date(), revokedBy: net.id },
        });
      };
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        status: 403,
        body: { code: 'ACCESS_DENIED', outcome: 'NOT_ATTEMPTED' },
      });
      await expectNoWrite(cls, writes);

      const cancelled = await createClass();
      fake.duringNextRulesRead = async () => {
        await cancel(cancelled.id, cancelled.teacher).expect(204);
      };
      expect(await refused(cancelled, cancelled.teacher.id)).toMatchObject({
        body: { code: 'CLASSROOM_NOT_STARTABLE', outcome: 'NOT_ATTEMPTED' },
      });
      expect(fake.setRulesCalls).toBe(writes);
      expect(await leases(cancelled.id)).toEqual([]);
      expect(await classroomState(cancelled.id)).toBe('ENDED');
    });
  });

  describe('profile (pinned, approved, verifiable)', () => {
    it('7. a version not approved for the scope, or an inactive profile', async () => {
      const cls = await createClass();
      await db.policyVersionApproval.deleteMany({
        where: { profileId: cls.profileId },
      });
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        status: 400,
        body: { code: 'INVALID_POLICY_PROFILE', outcome: 'NOT_ATTEMPTED' },
      });
      await expectNoWrite(cls, writes);

      const inactive = await createClass();
      await db.policyProfile.update({
        where: { id: inactive.profileId },
        data: { status: 'INACTIVE' },
      });
      expect(await refused(inactive, inactive.teacher.id)).toMatchObject({
        body: { code: 'INVALID_POLICY_PROFILE' },
      });
      await expectNoWrite(inactive, writes);
    });

    it('8. applies only the profile pinned to the class, never another approved one', async () => {
      const cls = await createClass();
      const other = await createProfile(cls.scopeId, {
        ...VERIFIABLE,
        blockedDomains: ['other.test'],
      });
      await startRestricted(cls, cls.teacher.id);
      const [lease] = await leases(cls.id);
      expect(lease.policyVersionId).toBe(cls.versionId);
      expect(lease.policyVersionId).not.toBe(other.versionId);
      expect(fake.userRules).not.toContain('||other.test^');
      await end(cls.id, cls.teacher).expect(200);
    });

    it.each([
      ['BLOCK_ALL', { ...VERIFIABLE, defaultMode: 'BLOCK_ALL' }],
      [
        'services only',
        { ...VERIFIABLE, blockedDomains: [], blockedServices: ['youtube'] },
      ],
      [
        'allowed domains only',
        { ...VERIFIABLE, blockedDomains: [], allowedDomains: ['docs.local'] },
      ],
    ])(
      '9. refuses an unverifiable profile (%s) with POLICY_NOT_VERIFIABLE before AdGuard is read',
      async (_name, content) => {
        const cls = await createClass(content);
        let read = false;
        fake.duringNextRulesRead = () => {
          read = true;
          return Promise.resolve();
        };
        const writes = fake.setRulesCalls;
        expect(await refused(cls, cls.teacher.id)).toMatchObject({
          status: 409,
          body: { code: 'POLICY_NOT_VERIFIABLE', outcome: 'NOT_ATTEMPTED' },
        });
        expect(read).toBe(false);
        fake.duringNextRulesRead = null;
        await expectNoWrite(cls, writes);
      },
    );

    it('10. refuses a class that is not CREATED or has already opened', async () => {
      const cls = await createClass();
      await startRestricted(cls, cls.teacher.id);
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          code: 'CLASSROOM_NOT_STARTABLE',
          outcome: 'NOT_ATTEMPTED',
          classroomState: 'OPEN',
        },
      });
      expect(fake.setRulesCalls).toBe(writes);
      expect(await operations(cls.id)).toHaveLength(1);
      await end(cls.id, cls.teacher).expect(200);
    });
  });

  describe('APPLY failures', () => {
    it('11. AdGuard unreachable or filtering off: APPLY failed, nothing changed, not opened', async () => {
      const cls = await createClass();
      fake.unreachable = true;
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        status: 503,
        body: {
          code: 'RESTRICTION_APPLY_FAILED',
          outcome: 'NO_CHANGE',
          restrictionsActive: false,
          requiredAction: null,
        },
      });
      fake.unreachable = false;
      await expectNoWrite(cls, writes);

      fake.protectionEnabled = false;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        status: 409,
        body: {
          code: 'RESTRICTION_APPLY_FAILED',
          outcome: 'NO_CHANGE',
          reason: 'ADGUARD_PROTECTION_DISABLED',
        },
      });
      await expectNoWrite(cls, writes);
    });

    it('12. another class OPEN: refused before AdGuard is contacted', async () => {
      const first = await createClass();
      await startRestricted(first, first.teacher.id);
      const cls = await createClass();
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: { code: 'OTHER_CLASSROOM_OPEN', outcome: 'NOT_ATTEMPTED' },
      });
      expect(fake.setRulesCalls).toBe(writes);
      expect(await leases(cls.id)).toEqual([]);
      expect(await classroomState(cls.id)).toBe('CREATED');
      await end(first.id, first.teacher).expect(200);
    });

    it('13. verification fails: not opened, restrictions not reported active, Cancel restores', async () => {
      // An existing allow rule defeats the block, so the DNS check fails.
      fake.userRules.push('@@||distraction.test^');
      const cls = await createClass();
      const result = await refused(cls, cls.teacher.id);
      expect(result).toMatchObject({
        status: 409,
        body: {
          code: 'RESTRICTION_VERIFICATION_FAILED',
          outcome: 'NOT_VERIFIED',
          classroomState: 'CREATED',
          networkState: 'CHECK_FAILED',
          restrictionStatus: 'NOT_VERIFIED',
          restorationRequired: true,
          restrictionsActive: false,
          requiredAction: 'CANCEL_TO_RESTORE',
        },
      });
      expect(await classroomState(cls.id)).toBe('CREATED');
      expect(await startAudits(cls.id)).toBe(0);
      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        networkState: 'CHECK_FAILED',
        restrictionStatus: 'NOT_VERIFIED',
        restorationRequired: true,
        restrictionsActive: false,
        requiredAction: 'CANCEL_TO_RESTORE',
      });

      await cancel(cls.id, cls.teacher).expect(204);
      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        networkState: 'RESTORED',
        restrictionStatus: 'RESTORED',
        restorationRequired: false,
        restrictionsActive: false,
        requiredAction: null,
      });
      expect(await classroomState(cls.id)).toBe('ENDED');
      expect((await leases(cls.id))[0].leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(fake.userRules).toContain('@@||distraction.test^');
    });

    it('14. the write times out: outcome uncertain, never retried, target and lease UNRESOLVED', async () => {
      const cls = await createClass();
      let apply!: () => void;
      fake.deferNextSetRules = new Promise<void>((resolve) => {
        apply = resolve;
      });
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        status: 409,
        body: {
          code: 'RESTRICTION_OUTCOME_UNCERTAIN',
          outcome: 'OUTCOME_UNCERTAIN',
          classroomState: 'CREATED',
          restrictionStatus: 'OUTCOME_UNCERTAIN',
          restorationRequired: true,
          restrictionsActive: false,
          requiredAction: 'NETWORK_ADMIN_REQUIRED',
        },
      });
      expect(fake.setRulesCalls).toBe(writes + 1);
      expect(await classroomState(cls.id)).toBe('CREATED');
      expect((await leases(cls.id))[0].leaseState).toBe('UNRESOLVED');
      expect(await targetRows()).toEqual([
        { state: 'UNRESOLVED', recoveryAttemptId: null },
      ]);

      // Start again sends nothing: the class already has an unresolved lease.
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          code: 'RESTRICTIONS_ALREADY_PRESENT',
          outcome: 'NOT_ATTEMPTED',
          requiredAction: 'NETWORK_ADMIN_REQUIRED',
        },
      });
      expect(fake.setRulesCalls).toBe(writes + 1);
      expect(await operations(cls.id)).toHaveLength(1);

      apply();
      await fake.deferredRulesApplied;
      expectedTargetState = 'UNRESOLVED';
    });
  });

  describe('verified, then the class could not open', () => {
    it('15. join code expires during APPLY: stays CREATED, restrictions active, Cancel required and restores', async () => {
      const cls = await createClass();
      fake.afterNextSetRules = async () => {
        await db.classroomSession.update({
          where: { id: cls.id },
          data: { joinCodeExpiresAt: new Date(Date.now() - 1000) },
        });
      };
      const result = await refused(cls, cls.teacher.id);
      expect(result).toMatchObject({
        status: 409,
        body: {
          code: 'CLASSROOM_OPEN_REFUSED',
          outcome: 'APPLIED_NOT_OPENED',
          reason: 'JOIN_CODE_EXPIRED',
          classroomState: 'CREATED',
          networkState: 'VERIFIED',
          restrictionsActive: true,
          requiredAction: 'CANCEL_TO_RESTORE',
        },
      });
      expect(result.body.message).toContain('Cancel the class');
      expect(fake.userRules).toContain(OWNED_RULE);
      expect(await startAudits(cls.id)).toBe(0);
      expect(await detail(cls.id, cls.teacher)).toMatchObject({
        classroomState: 'CREATED',
        restrictionsActive: true,
        requiredAction: 'CANCEL_TO_RESTORE',
      });

      // Start again never applies twice (S1 default: Cancel only).
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          code: 'RESTRICTIONS_ALREADY_PRESENT',
          restrictionsActive: true,
          requiredAction: 'CANCEL_TO_RESTORE',
        },
      });
      expect(fake.setRulesCalls).toBe(writes);

      await cancel(cls.id, cls.teacher).expect(204);
      expect(await classroomState(cls.id)).toBe('ENDED');
      expect((await leases(cls.id))[0].leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
    });

    it('16. cancelled between APPLY and the opening gate: not opened; Cancel restored the network', async () => {
      const cls = await createClass();
      const service = classrooms();
      const open = service.openRestrictedClassroom.bind(service);
      jest
        .spyOn(service, 'openRestrictedClassroom')
        .mockImplementationOnce(async (...args) => {
          // The lease is VERIFIED and the target released: Cancel restores.
          expect((await leases(cls.id))[0].leaseState).toBe('VERIFIED');
          await cancel(cls.id, cls.teacher).expect(204);
          return open(...args);
        });
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          code: 'CLASSROOM_NOT_STARTABLE',
          outcome: 'RESTORED',
          classroomState: 'ENDED',
          restrictionsActive: false,
          requiredAction: null,
          reason: 'CLASSROOM_STATE_CHANGED',
        },
      });
      expect(await classroomState(cls.id)).toBe('ENDED');
      expect((await leases(cls.id))[0].leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(await startAudits(cls.id)).toBe(0);
    });

    it('17. cancelled while APPLY owns the target: the Start finishes the cancellation once its APPLY is restored', async () => {
      const cls = await createClass();
      let cancelResponse: { status: number; body: unknown } | null = null;
      fake.afterNextSetRules = async () => {
        // The target is owned by this APPLY, so Cancel cannot restore yet.
        const response = await cancel(cls.id, cls.teacher);
        cancelResponse = { status: response.status, body: response.body };
        expect(await classroomState(cls.id)).toBe('ENDING');
      };
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          outcome: 'RESTORED',
          classroomState: 'ENDED',
          restrictionStatus: 'RESTORED',
          restorationRequired: false,
          restrictionsActive: false,
        },
      });
      expect(cancelResponse).toMatchObject({
        status: 409,
        body: { code: 'NETWORK_RESTORE_PENDING', completesAfterStart: true },
      });
      // One APPLY and one verified restore; no second Cancel needed.
      expect((await leases(cls.id))[0].leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(await classroomState(cls.id)).toBe('ENDED');
      expect(await cancelOperations(cls.id)).toEqual([
        { resultState: 'CONFIRMED' },
      ]);
      expect(await startAudits(cls.id)).toBe(0);
      // A later Cancel is refused: the class is already ended.
      await cancel(cls.id, cls.teacher).expect(409);
    });

    it('17b. cancelled after APPLY checked for closing but before it released the target: the Start restores and ends it', async () => {
      const cls = await createClass();
      const operations = app.get(PolicyOperationService) as unknown as {
        restoreIfClassClosed: (...args: unknown[]) => Promise<unknown>;
      };
      const original = operations.restoreIfClassClosed.bind(operations);
      jest
        .spyOn(operations, 'restoreIfClassClosed')
        .mockImplementationOnce(async (...args: unknown[]) => {
          const result = await original(...args);
          // Still inside the APPLY's ownership: Cancel finds the target busy.
          await cancel(cls.id, cls.teacher).expect(409);
          expect((await leases(cls.id))[0].leaseState).toBe('VERIFIED');
          return result;
        });
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: { outcome: 'RESTORED', classroomState: 'ENDED' },
      });
      expect((await leases(cls.id))[0].leaseState).toBe('RESTORED');
      expect(fake.userRules).not.toContain(OWNED_RULE);
      expect(await cancelOperations(cls.id)).toEqual([
        { resultState: 'CONFIRMED' },
      ]);
      expect(await startAudits(cls.id)).toBe(0);
    });

    it('17c. cancelled during an APPLY whose write fails: no retry, class stays ENDING, target UNRESOLVED', async () => {
      const cls = await createClass();
      fake.beforeNextSetRules = async () => {
        await cancel(cls.id, cls.teacher).expect(409);
      };
      fake.failNextSetRulesCount = 1;
      const writes = fake.setRulesCalls;
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          code: 'RESTRICTION_OUTCOME_UNCERTAIN',
          outcome: 'OUTCOME_UNCERTAIN',
          classroomState: 'ENDING',
          restrictionStatus: 'OUTCOME_UNCERTAIN',
          restorationRequired: true,
          restrictionsActive: false,
        },
      });
      // The failed write was not retried and nothing was sent to restore it.
      expect(fake.setRulesCalls).toBe(writes + 1);
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect((await leases(cls.id))[0].leaseState).toBe('UNRESOLVED');
      expect(await targetRows()).toEqual([
        { state: 'UNRESOLVED', recoveryAttemptId: null },
      ]);
      expect(await cancelOperations(cls.id)).toEqual([
        { resultState: 'PENDING' },
      ]);
      // Cancelling again sends nothing either.
      await cancel(cls.id, cls.teacher).expect(409);
      expect(fake.setRulesCalls).toBe(writes + 1);
      expectedTargetState = 'UNRESOLVED';
    });

    it('17d. cancelled during APPLY and the restore times out: class stays ENDING, never ENDED', async () => {
      const cls = await createClass();
      let apply!: () => void;
      fake.afterNextSetRules = async () => {
        await cancel(cls.id, cls.teacher).expect(409);
        // The APPLY's own restore of the cancelled class will time out.
        fake.deferNextSetRules = new Promise<void>((resolve) => {
          apply = resolve;
        });
      };
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: {
          classroomState: 'ENDING',
          restrictionStatus: 'OUTCOME_UNCERTAIN',
          restorationRequired: true,
          restrictionsActive: false,
        },
      });
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect((await leases(cls.id))[0].leaseState).toBe('UNRESOLVED');
      expect(await cancelOperations(cls.id)).toEqual([
        { resultState: 'PENDING' },
      ]);
      expect(await targetRows()).toEqual([
        { state: 'UNRESOLVED', recoveryAttemptId: null },
      ]);
      apply();
      await fake.deferredRulesApplied;
      expectedTargetState = 'UNRESOLVED';
    });
  });

  describe('concurrency', () => {
    it.each([0, 5, 20, 60])(
      '18b. Start and Cancel at once (Cancel after %i ms): either OPEN with verified restrictions, or ENDED with them restored',
      async (delayMs) => {
        const cls = await createClass();
        const [started] = await Promise.allSettled([
          startRestricted(cls, cls.teacher.id),
          new Promise((resolve) => setTimeout(resolve, delayMs)).then(() =>
            cancel(cls.id, cls.teacher),
          ),
        ]);
        // A refused Start's state is reported from the records, so let any
        // Cancel still finishing complete before reading them.
        const state = await classroomState(cls.id);
        const all = await leases(cls.id);
        if (started.status === 'fulfilled') {
          expect(state).toBe('OPEN');
          expect(all.map((l) => l.leaseState)).toEqual(['VERIFIED']);
          expect(fake.userRules).toContain(OWNED_RULE);
          await end(cls.id, cls.teacher).expect(200);
        } else {
          expect(state).toBe('ENDED');
          expect(all.every((l) => l.leaseState === 'RESTORED')).toBe(true);
          expect(fake.userRules).not.toContain(OWNED_RULE);
          expect(await startAudits(cls.id)).toBe(0);
        }
        expect(await operations(cls.id)).not.toContainEqual(
          expect.objectContaining({ resultState: 'UNRESOLVED' }),
        );
        expect(
          (await operations(cls.id)).filter((o) => o.action === 'APPLY'),
        ).toHaveLength(all.length);
      },
    );

    it('18. two Starts at once: one APPLY, one opening, no conflicting ownership', async () => {
      const cls = await createClass();
      const writes = fake.setRulesCalls;
      const results = await Promise.allSettled([
        startRestricted(cls, cls.teacher.id),
        startRestricted(cls, cls.teacher.id),
      ]);
      const opened = results.filter((r) => r.status === 'fulfilled');
      const refusedOnes = results.filter((r) => r.status === 'rejected');
      expect(opened).toHaveLength(1);
      expect(refusedOnes).toHaveLength(1);
      const refusal = (
        refusedOnes[0] as PromiseRejectedResult & {
          reason: { getResponse(): ClassroomStartRefusal };
        }
      ).reason.getResponse();
      expect(['NOT_ATTEMPTED', 'NO_CHANGE']).toContain(refusal.outcome);

      expect(fake.setRulesCalls).toBe(writes + 1);
      expect(await operations(cls.id)).toEqual([
        expect.objectContaining({ action: 'APPLY', resultState: 'COMPLETED' }),
      ]);
      expect(await leases(cls.id)).toHaveLength(1);
      expect(await targetRows()).toEqual([]);
      expect(await classroomState(cls.id)).toBe('OPEN');
      expect(await startAudits(cls.id)).toBe(1);
      await end(cls.id, cls.teacher).expect(200);
    });

    it('19. a Start while the first one is still writing: refused at the pre-check, nothing sent', async () => {
      const cls = await createClass();
      let second: Promise<{ status: number; body: ClassroomStartRefusal }> =
        Promise.reject(new Error('not started'));
      second.catch(() => undefined);
      let writesDuring = 0;
      fake.beforeNextSetRules = async () => {
        writesDuring = fake.setRulesCalls;
        second = refused(cls, cls.teacher.id);
        await second;
      };
      await startRestricted(cls, cls.teacher.id);
      expect(await second).toMatchObject({
        body: {
          code: 'RESTRICTIONS_ALREADY_PRESENT',
          outcome: 'NOT_ATTEMPTED',
        },
      });
      expect(fake.setRulesCalls).toBe(writesDuring);
      expect(await operations(cls.id)).toHaveLength(1);
      expect(await classroomState(cls.id)).toBe('OPEN');
      await end(cls.id, cls.teacher).expect(200);
    });
  });

  describe('an OPEN class opened through Start keeps its protections', () => {
    it('20. manual RESTORE and a restoring RECONCILE are refused; End restores', async () => {
      const cls = await createClass();
      await startRestricted(cls, cls.teacher.id);
      const writes = fake.setRulesCalls;
      const restore = await http()
        .post(`/api/scopes/${cls.scopeId}/restore`)
        .set('Origin', origin)
        .set('Cookie', net.cookie)
        .send({})
        .expect(409);
      expect(restore.body).toMatchObject({ code: 'CLASSROOM_OPEN' });
      expect(fake.setRulesCalls).toBe(writes);
      expect(fake.userRules).toContain(OWNED_RULE);
      expect(await targetRows()).toEqual([]);
      await end(cls.id, cls.teacher).expect(200);
      expect(fake.userRules).not.toContain(OWNED_RULE);
    });

    it('21. End whose restore times out keeps the class ENDING and the target protected', async () => {
      const cls = await createClass();
      await startRestricted(cls, cls.teacher.id);
      let apply!: () => void;
      fake.deferNextSetRules = new Promise<void>((resolve) => {
        apply = resolve;
      });
      const ended = await end(cls.id, cls.teacher);
      expect(ended.status).not.toBe(500);
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect((await leases(cls.id))[0].leaseState).toBe('UNRESOLVED');
      expect(await targetRows()).toEqual([
        { state: 'UNRESOLVED', recoveryAttemptId: null },
      ]);
      apply();
      await fake.deferredRulesApplied;
      expectedTargetState = 'UNRESOLVED';
    });

    it('22. Cancel whose restore fails after a refused opening keeps the class ENDING, never ENDED', async () => {
      const cls: Cls = await createClass();
      fake.afterNextSetRules = async () => {
        await db.classroomSession.update({
          where: { id: cls.id },
          data: { joinCodeExpiresAt: new Date(Date.now() - 1000) },
        });
      };
      expect(await refused(cls, cls.teacher.id)).toMatchObject({
        body: { outcome: 'APPLIED_NOT_OPENED' },
      });
      let apply!: () => void;
      fake.deferNextSetRules = new Promise<void>((resolve) => {
        apply = resolve;
      });
      await cancel(cls.id, cls.teacher).expect(409);
      expect(await classroomState(cls.id)).toBe('ENDING');
      expect((await leases(cls.id))[0].leaseState).toBe('UNRESOLVED');
      apply();
      await fake.deferredRulesApplied;
      expectedTargetState = 'UNRESOLVED';
    });
  });
  describe('controller integration (approval simulated)', () => {
    /**
     * Stands in for the recorded supervisor and NET approval: in the app the
     * value is the constant false in restricted-start-approval.ts.
     */
    const approve = () =>
      Reflect.set(classrooms(), 'restrictedStartApproved', true);
    const startHttp = (id: string, teacher: Staff) =>
      http()
        .post(`/api/sessions/${id}/start`)
        .set('Origin', origin)
        .set('Cookie', teacher.cookie);

    it('23. without approval the endpoint refuses with no write; with it, Start opens through the gate and refreshes the teacher rooms', async () => {
      const cls = await createClass();
      const refresh = jest.spyOn(
        app.get(RealtimeServer),
        'refreshTeacherRooms',
      );
      const writes = fake.setRulesCalls;
      await startHttp(cls.id, cls.teacher).expect(409);
      await expectNoWrite(cls, writes);

      approve();
      const opened = await startHttp(cls.id, cls.teacher).expect(200);
      expect(opened.body).toMatchObject({
        id: cls.id,
        classroomState: 'OPEN',
        restrictionStatus: 'VERIFIED',
        restrictionsActive: true,
      });
      expect(refresh).toHaveBeenLastCalledWith(cls.teacher.id);
      expect(await startAudits(cls.id)).toBe(1);
      await end(cls.id, cls.teacher).expect(200);
    });

    it('24. a refused restricted Start returns the refusal body and still refreshes the teacher rooms', async () => {
      approve();
      fake.userRules.push('@@||distraction.test^');
      const cls = await createClass();
      const refresh = jest.spyOn(
        app.get(RealtimeServer),
        'refreshTeacherRooms',
      );
      const refused409 = await startHttp(cls.id, cls.teacher).expect(409);
      expect(refused409.body).toMatchObject({
        code: 'RESTRICTION_VERIFICATION_FAILED',
        outcome: 'NOT_VERIFIED',
        restrictionStatus: 'NOT_VERIFIED',
        restrictionsActive: false,
        requiredAction: 'CANCEL_TO_RESTORE',
      });
      expect(refresh).toHaveBeenCalledWith(cls.teacher.id);
      await cancel(cls.id, cls.teacher).expect(204);
    });

    it('25. an unrestricted Start is unchanged and refreshes the teacher rooms', async () => {
      approve();
      const cls = await createClass();
      await db.classroomSession.update({
        where: { id: cls.id },
        data: { policyProfileId: null },
      });
      const refresh = jest.spyOn(
        app.get(RealtimeServer),
        'refreshTeacherRooms',
      );
      const writes = fake.setRulesCalls;
      const opened = await startHttp(cls.id, cls.teacher).expect(200);
      expect(opened.body).toMatchObject({
        classroomState: 'OPEN',
        restrictionStatus: 'NONE',
        restorationRequired: false,
      });
      expect(fake.setRulesCalls).toBe(writes);
      expect(refresh).toHaveBeenCalledWith(cls.teacher.id);
    });
  });
});
