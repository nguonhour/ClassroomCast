import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import type {
  ObservedConfiguration,
  PolicyOperationStatusResponse,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PolicyLeaseService } from '../../../src/modules/policy-enforcement/policy-lease.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';

describe('Policy apply, verify, status, restore & reconcile (T16.74–T16.91)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let netCookie: string;
  let netUserId: string;
  let ungrantedCookie: string;
  const fakeAdGuard = new FakeAdGuardServer();
  const userIds: string[] = [];
  const profileIds: string[] = [];
  const leaseIds: string[] = [];
  const scopeIds: string[] = [];
  let isolated: IsolatedPolicySchema;
  let expectedTargetState: 'UNRESOLVED' | null;

  const http = () => request(app.getHttpServer());

  async function createStaffAndLogin(code: 'TCH' | 'NET' | 'SYS') {
    const id = await fixtures.createTeacher();
    userIds.push(id);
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
    const res = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username: user.username, password })
      .expect(200);
    const cookie = res
      .get('Set-Cookie')!
      .find((c) => c.startsWith('staff_access='))!
      .split(';')[0];
    return { id, cookie };
  }

  async function createScopeProfileAndClassroom(options?: {
    blockedDomains?: string[];
    allowedDomains?: string[];
    blockedServices?: string[];
    classroomState?: 'CREATED' | 'OPEN';
  }) {
    const scopeId = await fixtures.createScope();
    scopeIds.push(scopeId);
    await db.userScopeGrant.create({
      data: { userId: netUserId, scopeId, grantedBy: netUserId },
    });

    const profile = await db.policyProfile.create({
      data: {
        name: `e2e-policy-${randomUUID()}`,
        description: 'E2E restriction profile',
        status: 'ACTIVE',
      },
    });
    profileIds.push(profile.id);

    const version = await db.policyVersion.create({
      data: {
        profileId: profile.id,
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: options?.blockedDomains ?? ['distraction.test'],
          allowedDomains: options?.allowedDomains ?? ['docs.local'],
          blockedServices: options?.blockedServices ?? ['youtube'],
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

    const classroom = await fixtures.createClassroom({
      teacherId: netUserId,
      scopeId,
      issuedAt: new Date(),
      state: options?.classroomState ?? 'OPEN',
    });
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { policyProfileId: profile.id },
    });

    return { scopeId, profileId: profile.id, versionId: version.id, classroom };
  }

  beforeEach(async () => {
    isolated = new IsolatedPolicySchema();
    await isolated.create();
    expectedTargetState = null;
    fakeAdGuard.reset();
    userIds.length = 0;
    profileIds.length = 0;
    leaseIds.length = 0;
    scopeIds.length = 0;
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    process.env.POLICY_MAX_AUTO_RETRIES = '1';

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AdGuardClient)
      .useValue(fakeAdGuard.asClient())
      .overrideProvider(DNS_RESOLVER_EXECUTOR)
      .useValue(fakeAdGuard.asDnsExecutor())
      .compile();

    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    db = app.get(PrismaService);
    expect(await db.policyTargetOwnership.count()).toBe(0);
    expect(await db.policyLease.count()).toBe(0);
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));

    const net = await createStaffAndLogin('NET');
    netUserId = net.id;
    netCookie = net.cookie;

    const other = await createStaffAndLogin('NET');
    ungrantedCookie = other.cookie;
  }, 30000);

  afterEach(async () => {
    try {
      if (db) {
        const owners = await db.policyTargetOwnership.findMany();
        expect(owners.map((owner) => owner.state)).toEqual(
          expectedTargetState ? [expectedTargetState] : [],
        );
        const pending = await db.policyLease.findMany({
          where: {
            leaseState: {
              in: [
                'APPLYING',
                'VERIFIED',
                'DEGRADED',
                'RESTORING',
                'UNRESOLVED',
              ],
            },
          },
          select: { leaseState: true },
        });
        expect(pending.map((lease) => lease.leaseState)).toEqual(
          expectedTargetState ? ['UNRESOLVED'] : [],
        );
      }
    } finally {
      await app?.close();
      await isolated?.dispose();
    }
  }, 30000);

  it('T16.75: exposes enforcement health status as up, degraded, and down', async () => {
    const upRes = await http()
      .get('/api/enforcement/health')
      .set('Cookie', netCookie)
      .expect(200);
    expect(upRes.body).toMatchObject({
      status: 'up',
      reachable: true,
      protectionEnabled: true,
      filteringEnabled: true,
      version: 'v1.0.2',
    });

    fakeAdGuard.filteringEnabled = false;
    const degradedRes = await http()
      .get('/api/enforcement/health')
      .set('Cookie', netCookie)
      .expect(503);
    expect(degradedRes.body).toMatchObject({
      status: 'degraded',
      reachable: true,
      filteringEnabled: false,
    });

    fakeAdGuard.unreachable = true;
    const downRes = await http()
      .get('/api/enforcement/health')
      .set('Cookie', netCookie)
      .expect(503);
    expect(downRes.body).toMatchObject({
      status: 'down',
      reachable: false,
    });
  });

  it('T16.76: requires an administrator role and a current grant on the target scope for policy writes', async () => {
    const { scopeId, classroom } = await createScopeProfileAndClassroom();
    const teacher = await createStaffAndLogin('TCH');
    await db.userScopeGrant.create({
      data: { userId: teacher.id, scopeId, grantedBy: netUserId },
    });

    const scopePath = `/api/scopes/${scopeId}`;
    await http()
      .get(`${scopePath}/status`)
      .set('Cookie', teacher.cookie)
      .expect(200);

    for (const [route, body] of [
      ['policy-operations', { classroomSessionId: classroom.id }],
      ['restore', {}],
      ['reconcile', { retry: true }],
    ] as const) {
      await http()
        .post(`${scopePath}/${route}`)
        .set('Origin', webOrigin)
        .set('Cookie', teacher.cookie)
        .send(body)
        .expect(403)
        .expect(({ body }) => {
          expect(body).toMatchObject({ code: 'ACCESS_DENIED' });
        });

      const response = await http()
        .post(`${scopePath}/${route}`)
        .set('Origin', webOrigin)
        .set('Cookie', ungrantedCookie)
        .send(body)
        .expect(403);
      expect(response.body).toMatchObject({ code: 'SCOPE_ACCESS_DENIED' });
    }

    expect(await db.policyLease.count({ where: { scopeId } })).toBe(0);
  });

  it('T16.92: persists interrupted restoration after bootstrap and retains the expired lease', async () => {
    const { scopeId, classroom, versionId } =
      await createScopeProfileAndClassroom();
    const baseline = { rules: ['||campus.test^'] };
    const lease = await db.policyLease.create({
      data: {
        classroomSessionId: classroom.id,
        scopeId,
        policyVersionId: versionId,
        leaseState: 'RESTORING',
        expiresAt: new Date(Date.now() - 60_000),
        originalConfiguration: baseline,
        ownedChanges: {},
        operations: {
          create: {
            operationId: randomUUID(),
            action: 'RESTORE',
            requestedState: 'RESTORE_BASELINE',
            resultState: 'PENDING',
          },
        },
      },
    });
    leaseIds.push(lease.id);

    const leases = app.get(PolicyLeaseService);
    await leases.onApplicationBootstrap();
    const recovered = await db.policyLease.findUniqueOrThrow({
      where: { id: lease.id },
      include: { operations: true },
    });
    expect(recovered).toMatchObject({
      leaseState: 'UNRESOLVED',
      originalConfiguration: baseline,
      operations: [{ action: 'RESTORE', resultState: 'UNRESOLVED' }],
    });
    // The target is quarantined, not released, so operator recovery can start
    // from it (recovery only claims an UNRESOLVED target).
    expectedTargetState = 'UNRESOLVED';
    const [target] = await db.policyTargetOwnership.findMany();
    expect(target).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: null,
    });

    // A second start finds the quarantined target and changes nothing.
    await leases.onApplicationBootstrap();
    expect(await db.policyTargetOwnership.findMany()).toEqual([target]);
    const status = await http()
      .get(`/api/scopes/${scopeId}/status`)
      .set('Cookie', netCookie)
      .expect(200);
    expect(status.body).toMatchObject({
      uiStatus: 'UNRESOLVED',
      statusFlags: { unresolved: true },
    });
    await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ classroomSessionId: classroom.id })
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'ADGUARD_TARGET_BUSY' });
      });
  });

  it('T16.92: bootstrap defers to a target another operation or recovery owns', async () => {
    const { scopeId, classroom, versionId } =
      await createScopeProfileAndClassroom();
    const lease = await db.policyLease.create({
      data: {
        classroomSessionId: classroom.id,
        scopeId,
        policyVersionId: versionId,
        leaseState: 'APPLYING',
        expiresAt: new Date(Date.now() + 60_000),
        ownedChanges: {},
      },
    });
    // An APPLY still running in another API process holds the target.
    await db.policyTargetOwnership.create({
      data: {
        targetKey: ADGUARD_MVP_TARGET,
        ownerToken: randomUUID(),
        state: 'ACTIVE',
      },
    });

    await app.get(PolicyLeaseService).onApplicationBootstrap();

    // Takeover and recovery decide; bootstrap neither relabels nor releases.
    expect(
      await db.policyLease.findUniqueOrThrow({ where: { id: lease.id } }),
    ).toMatchObject({ leaseState: 'APPLYING' });
    expect(
      (await db.policyTargetOwnership.findMany()).map((row) => row.state),
    ).toEqual(['ACTIVE']);

    // Remove this test's simulated in-flight operation.
    await db.policyLease.delete({ where: { id: lease.id } });
    await db.policyTargetOwnership.deleteMany();
  });

  // origin/develop's T16.96 opened a restricted class once an operator had
  // pre-applied a verified lease. That changes who triggers the policy (D04)
  // and was not adopted in the merge: restricted start stays disabled until an
  // approved restoration procedure exists. TODO(D04, T16.96)
  it('T16.96: keeps restricted start disabled, even after an operator verified a lease', async () => {
    const { scopeId, classroom } = await createScopeProfileAndClassroom();
    const teacher = await createStaffAndLogin('TCH');
    await db.userScopeGrant.create({
      data: { userId: teacher.id, scopeId, grantedBy: netUserId },
    });
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: {
        teacherId: teacher.id,
        classroomState: 'CREATED',
        openedAt: null,
      },
    });

    const start = () =>
      http()
        .post(`/api/sessions/${classroom.id}/start`)
        .set('Origin', webOrigin)
        .set('Cookie', teacher.cookie);
    await start().expect(409);
    const applied = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ classroomSessionId: classroom.id })
      .expect(200);
    const { lease } = applied.body as PolicyOperationStatusResponse;
    leaseIds.push(lease.id);
    expect(lease.leaseState).toBe('VERIFIED');

    await start()
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          message: 'Restriction enforcement has not been verified',
        });
      });
    expect(
      await db.classroomSession.findUniqueOrThrow({
        where: { id: classroom.id },
      }),
    ).toMatchObject({ classroomState: 'CREATED', openedAt: null });

    await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId: lease.id })
      .expect(200);
  });

  it.each([
    // The class is ENDED only once no restriction remains; a failed restore
    // keeps it ENDING with media closed until recovery restores the lease.
    {
      failures: 0,
      classroomState: 'ENDED',
      networkState: 'RESTORED',
      leaseState: 'RESTORED',
    },
    {
      failures: 5,
      classroomState: 'ENDING',
      networkState: 'RESTORE_FAILED',
      leaseState: 'UNRESOLVED',
    },
  ])(
    'T16.97: closes media independently when network state is $networkState',
    async ({ failures, classroomState, networkState, leaseState }) => {
      const { scopeId, classroom } = await createScopeProfileAndClassroom();
      const teacher = await createStaffAndLogin('TCH');
      await db.classroomSession.update({
        where: { id: classroom.id },
        data: { teacherId: teacher.id },
      });
      await db.userScopeGrant.create({
        data: { userId: teacher.id, scopeId, grantedBy: netUserId },
      });

      const applied = await http()
        .post(`/api/scopes/${scopeId}/policy-operations`)
        .set('Origin', webOrigin)
        .set('Cookie', netCookie)
        .send({ classroomSessionId: classroom.id })
        .expect(200);
      const { lease } = applied.body as PolicyOperationStatusResponse;
      leaseIds.push(lease.id);
      expect(lease.leaseState).toBe('VERIFIED');

      fakeAdGuard.failNextSetRulesCount = failures;
      // A failed closing restore leaves the target quarantined for recovery.
      if (leaseState === 'UNRESOLVED') expectedTargetState = 'UNRESOLVED';
      const ended = await http()
        .post(`/api/sessions/${classroom.id}/end`)
        .set('Origin', webOrigin)
        .set('Cookie', teacher.cookie)
        .expect(200);
      expect(ended.body).toMatchObject({
        classroomState,
        mediaClosureUnresolved: false,
        networkState,
      });
      expect(
        await db.policyLease.findUnique({ where: { id: lease.id } }),
      ).toMatchObject({ leaseState });
    },
  );

  it('T16.78–T16.89: applies policy under exclusive lease, reads back, verifies blocked & allowed domains, exposes status API, restores only owned changes while keeping campus IT rules, and verifies restoration', async () => {
    // A manual restore is refused for an OPEN class (D04 item 9).
    const { scopeId, classroom } = await createScopeProfileAndClassroom({
      classroomState: 'CREATED',
    });

    // Staff without an active UserScopeGrant for this scope is denied.
    await http()
      .get(`/api/scopes/${scopeId}/status`)
      .set('Cookie', ungrantedCookie)
      .expect(403);

    // Before apply: status API exposes DESIRED separately from APPLYING/VERIFIED.
    const desiredRes = await http()
      .get(`/api/scopes/${scopeId}/status`)
      .set('Cookie', netCookie)
      .expect(200);
    const desiredStatus = desiredRes.body as ScopePolicyStatusResponse;
    expect(desiredStatus.uiStatus).toBe('DESIRED');
    expect(desiredStatus.statusFlags).toMatchObject({
      desired: true,
      applying: false,
      verified: false,
      restoring: false,
    });

    // Apply policy (T16.80, T16.81, T16.83, T16.84).
    const applyOpId = `op-apply-${randomUUID()}`;
    const applyRes = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({
        classroomSessionId: classroom.id,
        operationId: applyOpId,
      })
      .expect(200);

    const applied = applyRes.body as PolicyOperationStatusResponse;
    leaseIds.push(applied.lease.id);
    expect(applied.uiStatus).toBe('VERIFIED');
    expect(applied.statusFlags).toMatchObject({
      verified: true,
      degraded: false,
      failed: false,
      restoring: false,
    });
    expect(applied.operation).toMatchObject({
      operationId: applyOpId,
      action: 'APPLY',
      acceptedState: 'ACCEPTED',
      observedState: 'OBSERVED',
      verifiedState: 'VERIFIED',
      resultState: 'COMPLETED',
    });
    expect(applied.operation.verifiedAt).not.toBeNull();
    expect(applied.verification.readBack?.passed).toBe(true);
    expect(applied.verification.blockedDomainCheck).toMatchObject({
      domain: 'distraction.test',
      expected: 'BLOCKED',
      observed: 'BLOCKED',
      passed: true,
    });
    expect(applied.verification.allowedExceptionCheck).toMatchObject({
      domain: 'docs.local',
      expected: 'ALLOWED',
      observed: 'ALLOWED',
      passed: true,
    });

    // Idempotent replay with same operationId does not mutate AdGuard again.
    const callsBeforeReplay = fakeAdGuard.setRulesCalls;
    const replayRes = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({
        classroomSessionId: classroom.id,
        operationId: applyOpId,
      })
      .expect(200);
    const replayed = replayRes.body as PolicyOperationStatusResponse;
    expect(replayed.operation.operationId).toBe(applyOpId);
    expect(fakeAdGuard.setRulesCalls).toBe(callsBeforeReplay);

    // Exclusive lease: a second apply with a new operationId is rejected with 409.
    await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({
        classroomSessionId: classroom.id,
        operationId: `op-conflict-${randomUUID()}`,
      })
      .expect(409);

    // Operation status endpoint returns verified operation state (T16.86).
    const opStatusRes = await http()
      .get(`/api/scopes/${scopeId}/policy-operations/${applyOpId}`)
      .set('Cookie', netCookie)
      .expect(200);
    const opStatus = opStatusRes.body as PolicyOperationStatusResponse;
    expect(opStatus.uiStatus).toBe('VERIFIED');

    // Campus IT adds an unrelated security rule while the class is running.
    fakeAdGuard.userRules.push('||campus-it-emergency.test^');

    // Restore owned changes (T16.88) and verify restoration (T16.89).
    const restoreOpId = `op-restore-${randomUUID()}`;
    const restoreRes = await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ operationId: restoreOpId })
      .expect(200);

    const restored = restoreRes.body as PolicyOperationStatusResponse;
    expect(restored.uiStatus).toBe('RESTORED');
    expect(restored.lease.leaseState).toBe('RESTORED');
    expect(restored.operation).toMatchObject({
      operationId: restoreOpId,
      action: 'RESTORE',
      verifiedState: 'VERIFIED',
      resultState: 'COMPLETED',
    });
    expect(restored.verification.restoreBaselineMatched).toBe(true);
    expect(restored.verification.readBack?.externalAdditions).toEqual([
      '||campus-it-emergency.test^',
    ]);

    // Unrelated pre-existing rules, mid-class IT rule, and schedule all survive intact.
    expect(fakeAdGuard.userRules).toEqual([
      '@@||school.local^',
      '||preexisting-malware.test^',
      '||campus-it-emergency.test^',
    ]);
    expect(fakeAdGuard.blockedServices).toEqual({
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    });
  });

  it('T16.83: marks lease DEGRADED (never VERIFIED) when an existing allow rule defeats blocking', async () => {
    fakeAdGuard.userRules.push('@@||distraction.test^');
    const { scopeId, classroom } = await createScopeProfileAndClassroom({
      // CREATED: a manual restore is refused for an OPEN class (D04).
      classroomState: 'CREATED',
      blockedDomains: ['distraction.test'],
      allowedDomains: ['docs.local'],
      blockedServices: [],
    });

    const res = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ classroomSessionId: classroom.id })
      .expect(200);

    const body = res.body as PolicyOperationStatusResponse;
    leaseIds.push(body.lease.id);
    expect(body.uiStatus).toBe('DEGRADED');
    expect(body.lease.leaseState).toBe('DEGRADED');
    expect(body.statusFlags).toMatchObject({
      degraded: true,
      failed: true,
      verified: false,
    });
    expect(body.verification.readBack?.passed).toBe(true);
    expect(body.verification.blockedDomainCheck?.passed).toBe(false);
    expect(body.operation.verifiedAt).toBeNull();
    const restored = await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId: body.lease.id })
      .expect(200);
    expect(
      (restored.body as PolicyOperationStatusResponse).lease.leaseState,
    ).toBe('RESTORED');
  });

  it('T16.90: quarantines an ambiguous apply without retry or ordinary reconciliation', async () => {
    const { scopeId, classroom } = await createScopeProfileAndClassroom({
      blockedDomains: ['retry-block.test'],
      allowedDomains: ['docs.local'],
      blockedServices: [],
    });
    fakeAdGuard.failNextSetRulesCount = 1;
    const response = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ classroomSessionId: classroom.id })
      .expect(200);
    const unresolved = response.body as PolicyOperationStatusResponse;
    leaseIds.push(unresolved.lease.id);
    expectedTargetState = 'UNRESOLVED';
    expect(unresolved.uiStatus).toBe('UNRESOLVED');
    expect(unresolved.lease.leaseState).toBe('UNRESOLVED');
    expect(unresolved.operation.resultState).toBe('UNRESOLVED');
    expect(unresolved.operation.verifiedAt).toBeNull();
    expect(fakeAdGuard.setRulesCalls).toBe(1);
    expect(
      (unresolved.desired.originalConfiguration as ObservedConfiguration)
        .userRules,
    ).toEqual(['@@||school.local^', '||preexisting-malware.test^']);
    const owner = await db.policyTargetOwnership.findFirstOrThrow();
    expect(owner.state).toBe('UNRESOLVED');
    fakeAdGuard.failNextSetRulesCount = 0;
    const blocked = await http()
      .post(`/api/scopes/${scopeId}/reconcile`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId: unresolved.lease.id, retry: true })
      .expect(409);
    expect(blocked.body as unknown).toMatchObject({
      code: 'ADGUARD_TARGET_BUSY',
    });
    const blockedApply = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ classroomSessionId: classroom.id })
      .expect(409);
    expect(blockedApply.body as unknown).toMatchObject({
      code: 'ADGUARD_TARGET_BUSY',
    });
    const blockedRestore = await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId: unresolved.lease.id })
      .expect(409);
    expect(blockedRestore.body as unknown).toMatchObject({
      code: 'ADGUARD_TARGET_BUSY',
    });
    expect(fakeAdGuard.setRulesCalls).toBe(1);
    expect(await db.policyTargetOwnership.findFirstOrThrow()).toMatchObject({
      ownerToken: owner.ownerToken,
      state: 'UNRESOLVED',
    });
    expect(
      (
        await db.policyLease.findUniqueOrThrow({
          where: { id: unresolved.lease.id },
        })
      ).leaseState,
    ).toBe('UNRESOLVED');
  });

  it('T16.90: reconciles a degraded but non-ambiguous apply', async () => {
    const { scopeId, classroom } = await createScopeProfileAndClassroom({
      // CREATED: a manual restore is refused for an OPEN class (D04).
      classroomState: 'CREATED',
      blockedDomains: ['degraded-reconcile.test'],
      allowedDomains: ['docs.local'],
      blockedServices: [],
    });
    const applied = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({
        classroomSessionId: classroom.id,
        blockedVerifyDomain: 'docs.local',
      })
      .expect(200);
    const degraded = applied.body as PolicyOperationStatusResponse;
    leaseIds.push(degraded.lease.id);
    expect(degraded.lease.leaseState).toBe('DEGRADED');
    const reconciled = await http()
      .post(`/api/scopes/${scopeId}/reconcile`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId: degraded.lease.id, retry: true })
      .expect(200);
    expect(
      (reconciled.body as PolicyOperationStatusResponse).lease.leaseState,
    ).toBe('VERIFIED');
    const restored = await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId: degraded.lease.id })
      .expect(200);
    expect(
      (restored.body as PolicyOperationStatusResponse).lease.leaseState,
    ).toBe('RESTORED');
  });

  it('T16.91: quarantines an ambiguous restore and rejects ordinary reconciliation', async () => {
    const { scopeId, classroom } = await createScopeProfileAndClassroom({
      // CREATED: a manual restore is refused for an OPEN class (D04).
      classroomState: 'CREATED',
      blockedDomains: ['sticky-block.test'],
      allowedDomains: ['docs.local'],
      blockedServices: [],
    });

    const applyRes = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ classroomSessionId: classroom.id })
      .expect(200);
    const leaseId = (applyRes.body as PolicyOperationStatusResponse).lease.id;
    leaseIds.push(leaseId);

    // Persistent failure during restore -> must NEVER mark RESTORED.
    fakeAdGuard.failNextSetRulesCount = 5;
    const failedRestoreRes = await http()
      .post(`/api/scopes/${scopeId}/restore`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId })
      .expect(200);

    const failedRestore =
      failedRestoreRes.body as PolicyOperationStatusResponse;
    expectedTargetState = 'UNRESOLVED';
    expect(failedRestore.uiStatus).toBe('UNRESOLVED');
    expect(failedRestore.lease.leaseState).toBe('UNRESOLVED');
    expect(failedRestore.operation.resultState).toBe('UNRESOLVED');
    expect(failedRestore.operation.verifiedAt).toBeNull();

    // Status API keeps UNRESOLVED visible and scope stays locked.
    const statusRes = await http()
      .get(`/api/scopes/${scopeId}/status`)
      .set('Cookie', netCookie)
      .expect(200);
    const unresolvedStatus = statusRes.body as ScopePolicyStatusResponse;
    expect(unresolvedStatus.uiStatus).toBe('UNRESOLVED');
    expect(unresolvedStatus.statusFlags.unresolved).toBe(true);

    const calls = fakeAdGuard.setRulesCalls;
    const owner = await db.policyTargetOwnership.findFirstOrThrow();
    expect(owner.state).toBe('UNRESOLVED');
    fakeAdGuard.failNextSetRulesCount = 0;
    const blocked = await http()
      .post(`/api/scopes/${scopeId}/reconcile`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({ leaseId, retry: true })
      .expect(409);
    expect(blocked.body as unknown).toMatchObject({
      code: 'ADGUARD_TARGET_BUSY',
    });
    expect(fakeAdGuard.setRulesCalls).toBe(calls);
    expect(await db.policyTargetOwnership.findFirstOrThrow()).toMatchObject({
      ownerToken: owner.ownerToken,
      state: 'UNRESOLVED',
    });
    expect(
      (await db.policyLease.findUniqueOrThrow({ where: { id: leaseId } }))
        .leaseState,
    ).toBe('UNRESOLVED');
    expect(fakeAdGuard.userRules).toContain('||sticky-block.test^');
  });
});
