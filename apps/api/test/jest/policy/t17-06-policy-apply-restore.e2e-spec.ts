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
  PolicyProfileRecord,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import {
  DNS_RESOLVER_EXECUTOR,
  DnsVerificationService,
} from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';

/**
 * T17.06 — Test policy apply and restore end-to-end.
 *
 * Covers the complete apply -> read-back -> verify -> class run -> restore ->
 * read-back -> verify restoration cycle:
 *
 * 1. Deterministic enforcement-target suite (always runs in `test:e2e`) using
 *    `FakeAdGuardServer` + real PostgreSQL + full Nest `AppModule`.
 * 2. Live AdGuard Home enforcement-target suite (opt-in via `TEST_ADGUARD=1`
 *    with `pnpm adguard:dev` running) verifying real AdGuard Home HTTP control
 *    API read-back and real DNS queries before apply, during enforcement, and
 *    after restoration while preserving pre-existing rules.
 */
describe('T17.06: Policy apply -> read-back -> verify -> restore -> verify restoration (E2E)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let webOrigin: string;
  let sysCookie: string;
  let netCookie: string;
  let tchCookie: string;
  let sysId: string;
  let netId: string;
  let tchId: string;
  const fakeAdGuard = new FakeAdGuardServer();
  const prevDnsHost = process.env.ADGUARD_DNS_HOST;
  const prevMaxRetries = process.env.POLICY_MAX_AUTO_RETRIES;
  const userIds: string[] = [];
  const profileIds: string[] = [];
  const scopeIds: string[] = [];
  const classroomIds: string[] = [];

  const http = () => request(app.getHttpServer());

  async function createStaffAndSignIn(roleCode: 'SYS' | 'NET' | 'TCH') {
    const id = await fixtures.createTeacher();
    userIds.push(id);
    const password = randomUUID();
    const user = await db.user.update({
      where: { id },
      data: { passwordHash: await hash(password) },
    });
    const role = await db.role.upsert({
      where: { code: roleCode },
      update: {},
      create: { code: roleCode, name: roleCode, status: 'ACTIVE' },
    });
    await db.userRole.create({
      data: { userId: id, roleId: role.id, assignedBy: id },
    });
    const loginRes = await http()
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ username: user.username, password })
      .expect(200);
    const cookie = loginRes
      .get('Set-Cookie')!
      .find((entry) => entry.startsWith('staff_access='))!
      .split(';')[0];
    return { id, cookie };
  }

  beforeAll(async () => {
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
    webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));

    const sys = await createStaffAndSignIn('SYS');
    const net = await createStaffAndSignIn('NET');
    const tch = await createStaffAndSignIn('TCH');
    sysId = sys.id;
    sysCookie = sys.cookie;
    netId = net.id;
    netCookie = net.cookie;
    tchId = tch.id;
    tchCookie = tch.cookie;
  });

  beforeEach(() => {
    fakeAdGuard.reset();
  });

  afterAll(async () => {
    try {
      if (db) {
        await db.auditEvent.deleteMany({
          where: {
            OR: [
              { actorUserId: { in: userIds } },
              { scopeId: { in: scopeIds } },
              { classroomSessionId: { in: classroomIds } },
            ],
          },
        });
        await db.policyOperation.deleteMany({
          where: { policyLease: { scopeId: { in: scopeIds } } },
        });
        await db.policyLease.deleteMany({
          where: { scopeId: { in: scopeIds } },
        });
        await db.classOperation.deleteMany({
          where: { classroomSessionId: { in: classroomIds } },
        });
        await db.mediaGrant.deleteMany({
          where: { classroomSessionId: { in: classroomIds } },
        });
        await db.broadcastSession.deleteMany({
          where: { classroomSessionId: { in: classroomIds } },
        });
        await db.classroomSession.deleteMany({
          where: { id: { in: classroomIds } },
        });
        await db.policyVersionApproval.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await db.policyProfileScope.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await db.userScopeGrant.deleteMany({
          where: { userId: { in: userIds } },
        });
        await db.authSessionToken.deleteMany({
          where: { authSession: { userId: { in: userIds } } },
        });
        await db.authSession.deleteMany({
          where: { userId: { in: userIds } },
        });
        await db.userRole.deleteMany({ where: { userId: { in: userIds } } });
        await fixtures?.cleanup();
        if (profileIds.length > 0) {
          await db.policyVersion.deleteMany({
            where: { profileId: { in: profileIds } },
          });
          await db.policyProfile.deleteMany({
            where: { id: { in: profileIds } },
          });
        }
      }
    } finally {
      if (prevDnsHost === undefined) delete process.env.ADGUARD_DNS_HOST;
      else process.env.ADGUARD_DNS_HOST = prevDnsHost;
      if (prevMaxRetries === undefined)
        delete process.env.POLICY_MAX_AUTO_RETRIES;
      else process.env.POLICY_MAX_AUTO_RETRIES = prevMaxRetries;
      await app?.close();
    }
  });

  it('executes full classroom restriction lifecycle: baseline -> apply -> read-back -> verify -> open class -> preserve mid-class IT rule -> end class -> restore -> verify restoration', async () => {
    const scopeId = await fixtures.createScope();
    scopeIds.push(scopeId);
    await db.userScopeGrant.createMany({
      data: [sysId, netId, tchId].map((userId) => ({
        scopeId,
        userId,
        grantedBy: sysId,
      })),
    });

    // 1. Pre-flight enforcement health check.
    await http()
      .get('/api/enforcement/health')
      .set('Cookie', netCookie)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'up',
          reachable: true,
          protectionEnabled: true,
          filteringEnabled: true,
        });
      });

    // 2. SYS creates profile with blocked domain + allowed exception; NET approves for scope.
    const profileRes = await http()
      .post('/api/policy-profiles')
      .set('Origin', webOrigin)
      .set('Cookie', sysCookie)
      .send({
        scopeIds: [scopeId],
        name: `T17.06 Exam Profile ${randomUUID().slice(0, 6)}`,
        description: 'Block social media, keep Wikipedia reachable',
        blockedDomains: ['social-exam.test'],
        allowedDomains: ['wikipedia.org'],
      })
      .expect(201);
    const profile = profileRes.body as PolicyProfileRecord;
    profileIds.push(profile.id);

    await http()
      .post(
        `/api/policy-profiles/${profile.id}/scopes/${scopeId}/versions/${profile.latestVersion.id}/approve`,
      )
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .expect(204);

    // 3. Teacher creates classroom selecting that profile; cannot start before policy is VERIFIED.
    const classRes = await http()
      .post('/api/sessions')
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .send({
        title: 'T17.06 Verified Policy Class',
        capacity: 50,
        admissionMode: 'MANUAL',
        scopeId,
        policyProfileId: profile.id,
      })
      .expect(201);
    const classroomId = (classRes.body as { id: string }).id;
    classroomIds.push(classroomId);

    const statusBeforeApply = (
      await http()
        .get(`/api/scopes/${scopeId}/status`)
        .set('Cookie', netCookie)
        .expect(200)
    ).body as ScopePolicyStatusResponse;
    expect(statusBeforeApply.uiStatus).toBe('DESIRED');

    await http()
      .post(`/api/sessions/${classroomId}/start`)
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .expect(409);

    // 4. NET applies policy -> baseline saved, rules written, read back, and DNS-verified.
    const applyOpId = `op-t17-06-apply-${randomUUID()}`;
    const applyRes = await http()
      .post(`/api/scopes/${scopeId}/policy-operations`)
      .set('Origin', webOrigin)
      .set('Cookie', netCookie)
      .send({
        classroomSessionId: classroomId,
        operationId: applyOpId,
      })
      .expect(200);
    const applied = applyRes.body as PolicyOperationStatusResponse;

    expect(applied.uiStatus).toBe('VERIFIED');
    expect(applied.lease.leaseState).toBe('VERIFIED');
    expect(applied.verification.readBack?.passed).toBe(true);
    expect(applied.verification.blockedDomainCheck).toMatchObject({
      domain: 'social-exam.test',
      expected: 'BLOCKED',
      observed: 'BLOCKED',
      passed: true,
    });
    expect(applied.verification.allowedExceptionCheck).toMatchObject({
      domain: 'wikipedia.org',
      expected: 'ALLOWED',
      observed: 'ALLOWED',
      passed: true,
    });
    expect(
      (applied.desired.originalConfiguration as ObservedConfiguration)
        .userRules,
    ).toEqual(['@@||school.local^', '||preexisting-malware.test^']);

    // 5. Teacher can now open the restricted classroom cleanly.
    const openRes = await http()
      .post(`/api/sessions/${classroomId}/start`)
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .expect(200);
    expect(openRes.body).toMatchObject({
      classroomState: 'OPEN',
      networkState: 'VERIFIED',
    });

    // Simulate an unrelated IT security rule added while class is active.
    fakeAdGuard.userRules.push('||midclass-campus-security.test^');

    // 6. Teacher ends class -> owned changes restored, read back, and restoration verified.
    const endRes = await http()
      .post(`/api/sessions/${classroomId}/end`)
      .set('Origin', webOrigin)
      .set('Cookie', tchCookie)
      .expect(200);
    expect(endRes.body).toMatchObject({
      classroomState: 'ENDED',
      mediaClosureUnresolved: false,
      networkState: 'RESTORED',
    });

    const statusAfterEnd = (
      await http()
        .get(`/api/scopes/${scopeId}/status`)
        .set('Cookie', netCookie)
        .expect(200)
    ).body as ScopePolicyStatusResponse;
    expect(statusAfterEnd.uiStatus).toBe('RESTORED');
    expect(statusAfterEnd.verification.restoreBaselineMatched).toBe(true);
    expect(statusAfterEnd.verification.readBack?.passed).toBe(true);

    // Owned classroom rules removed; baseline rules + mid-class IT rule preserved intact.
    expect(fakeAdGuard.userRules).toEqual([
      '@@||school.local^',
      '||preexisting-malware.test^',
      '||midclass-campus-security.test^',
    ]);
  });
});

const liveAdGuardDescribe =
  process.env.TEST_ADGUARD === '1' ? describe : describe.skip;

liveAdGuardDescribe(
  'T17.06 (live AdGuard Home target): real apply -> read-back -> DNS verify -> restore -> verify restoration',
  () => {
    let app: INestApplication<App>;
    let db: PrismaService;
    let fixtures: ClassroomFixtures;
    let adguardClient: AdGuardClient;
    let dnsVerifier: DnsVerificationService;
    let webOrigin: string;
    let sysCookie: string;
    let netCookie: string;
    let tchCookie: string;
    let sysId: string;
    let netId: string;
    let tchId: string;
    let initialUserRules: string[] = [];
    const sentinelRule = '||t17-06-sentinel-keep.invalid^';
    const userIds: string[] = [];
    const profileIds: string[] = [];
    const scopeIds: string[] = [];
    const classroomIds: string[] = [];

    const http = () => request(app.getHttpServer());

    async function createStaffAndSignIn(roleCode: 'SYS' | 'NET' | 'TCH') {
      const id = await fixtures.createTeacher();
      userIds.push(id);
      const password = randomUUID();
      const user = await db.user.update({
        where: { id },
        data: { passwordHash: await hash(password) },
      });
      const role = await db.role.upsert({
        where: { code: roleCode },
        update: {},
        create: { code: roleCode, name: roleCode, status: 'ACTIVE' },
      });
      await db.userRole.create({
        data: { userId: id, roleId: role.id, assignedBy: id },
      });
      const loginRes = await http()
        .post('/api/auth/login')
        .set('Origin', webOrigin)
        .send({ username: user.username, password })
        .expect(200);
      const cookie = loginRes
        .get('Set-Cookie')!
        .find((entry) => entry.startsWith('staff_access='))!
        .split(';')[0];
      return { id, cookie };
    }

    beforeAll(async () => {
      const mod = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = mod.createNestApplication();
      app.setGlobalPrefix('api');
      await app.init();

      db = app.get(PrismaService);
      adguardClient = app.get(AdGuardClient);
      dnsVerifier = app.get(DnsVerificationService);
      webOrigin = app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN');
      fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));

      const sys = await createStaffAndSignIn('SYS');
      const net = await createStaffAndSignIn('NET');
      const tch = await createStaffAndSignIn('TCH');
      sysId = sys.id;
      sysCookie = sys.cookie;
      netId = net.id;
      netCookie = net.cookie;
      tchId = tch.id;
      tchCookie = tch.cookie;

      const filtering = await adguardClient.getFilteringStatus();
      initialUserRules = [...filtering.userRules];
    });

    afterAll(async () => {
      try {
        if (adguardClient) {
          await adguardClient
            .setFilteringRules(
              initialUserRules.filter((rule) => rule !== sentinelRule),
            )
            .catch(() => undefined);
          await adguardClient.clearDnsCache().catch(() => undefined);
        }
        if (db) {
          await db.auditEvent.deleteMany({
            where: {
              OR: [
                { actorUserId: { in: userIds } },
                { scopeId: { in: scopeIds } },
                { classroomSessionId: { in: classroomIds } },
              ],
            },
          });
          await db.policyOperation.deleteMany({
            where: { policyLease: { scopeId: { in: scopeIds } } },
          });
          await db.policyLease.deleteMany({
            where: { scopeId: { in: scopeIds } },
          });
          await db.classOperation.deleteMany({
            where: { classroomSessionId: { in: classroomIds } },
          });
          await db.mediaGrant.deleteMany({
            where: { classroomSessionId: { in: classroomIds } },
          });
          await db.broadcastSession.deleteMany({
            where: { classroomSessionId: { in: classroomIds } },
          });
          await db.classroomSession.deleteMany({
            where: { id: { in: classroomIds } },
          });
          await db.policyVersionApproval.deleteMany({
            where: { profileId: { in: profileIds } },
          });
          await db.policyProfileScope.deleteMany({
            where: { profileId: { in: profileIds } },
          });
          await db.userScopeGrant.deleteMany({
            where: { userId: { in: userIds } },
          });
          await db.authSessionToken.deleteMany({
            where: { authSession: { userId: { in: userIds } } },
          });
          await db.authSession.deleteMany({
            where: { userId: { in: userIds } },
          });
          await db.userRole.deleteMany({ where: { userId: { in: userIds } } });
          await fixtures?.cleanup();
          if (profileIds.length > 0) {
            await db.policyVersion.deleteMany({
              where: { profileId: { in: profileIds } },
            });
            await db.policyProfile.deleteMany({
              where: { id: { in: profileIds } },
            });
          }
        }
      } finally {
        await app?.close();
      }
    });

    it('verifies live AdGuard Home DNS before apply, during enforcement, and after restoration without clobbering unrelated rules', async () => {
      const blockedDomain =
        process.env.TEST_ADGUARD_BLOCKED_DOMAIN ?? 'example.com';
      const allowedDomain =
        process.env.TEST_ADGUARD_ALLOWED_DOMAIN ?? 'wikipedia.org';

      // 1. Live enforcement target is reachable & healthy.
      const healthRes = await http()
        .get('/api/enforcement/health')
        .set('Cookie', netCookie)
        .expect(200);
      expect(healthRes.body).toMatchObject({
        status: 'up',
        reachable: true,
        protectionEnabled: true,
        filteringEnabled: true,
      });

      // Seed an unrelated sentinel rule that must survive apply and restore.
      const rulesWithSentinel = [
        ...initialUserRules.filter((r) => r !== sentinelRule),
        sentinelRule,
      ];
      await adguardClient.setFilteringRules(rulesWithSentinel);
      await adguardClient.clearDnsCache();

      // Baseline DNS check: both domains resolve normally before restriction.
      const baselineBlockedCheck =
        await dnsVerifier.verifyAllowedException(blockedDomain);
      expect(baselineBlockedCheck.passed).toBe(true);
      const baselineAllowedCheck =
        await dnsVerifier.verifyAllowedException(allowedDomain);
      expect(baselineAllowedCheck.passed).toBe(true);

      const scopeId = await fixtures.createScope();
      scopeIds.push(scopeId);
      await db.userScopeGrant.createMany({
        data: [sysId, netId, tchId].map((userId) => ({
          scopeId,
          userId,
          grantedBy: sysId,
        })),
      });

      const profileRes = await http()
        .post('/api/policy-profiles')
        .set('Origin', webOrigin)
        .set('Cookie', sysCookie)
        .send({
          scopeIds: [scopeId],
          name: `T17.06 Live AdGuard ${randomUUID().slice(0, 6)}`,
          blockedDomains: [blockedDomain],
          allowedDomains: [allowedDomain],
        })
        .expect(201);
      const profile = profileRes.body as PolicyProfileRecord;
      profileIds.push(profile.id);

      await http()
        .post(
          `/api/policy-profiles/${profile.id}/scopes/${scopeId}/versions/${profile.latestVersion.id}/approve`,
        )
        .set('Origin', webOrigin)
        .set('Cookie', netCookie)
        .expect(204);

      const classRes = await http()
        .post('/api/sessions')
        .set('Origin', webOrigin)
        .set('Cookie', tchCookie)
        .send({
          title: 'T17.06 Live AdGuard Class',
          capacity: 30,
          admissionMode: 'MANUAL',
          scopeId,
          policyProfileId: profile.id,
        })
        .expect(201);
      const classroomId = (classRes.body as { id: string }).id;
      classroomIds.push(classroomId);

      // 2. Apply -> read-back -> real DNS verify on live AdGuard Home.
      const applyRes = await http()
        .post(`/api/scopes/${scopeId}/policy-operations`)
        .set('Origin', webOrigin)
        .set('Cookie', netCookie)
        .send({ classroomSessionId: classroomId })
        .expect(200);
      const applied = applyRes.body as PolicyOperationStatusResponse;
      expect(applied.uiStatus).toBe('VERIFIED');
      expect(applied.verification.readBack?.passed).toBe(true);
      expect(applied.verification.blockedDomainCheck?.passed).toBe(true);
      expect(applied.verification.allowedExceptionCheck?.passed).toBe(true);

      // Open class under verified restriction.
      await http()
        .post(`/api/sessions/${classroomId}/start`)
        .set('Origin', webOrigin)
        .set('Cookie', tchCookie)
        .expect(200);

      // 3. End class -> restore owned rules -> verify restoration against live AdGuard Home.
      const endRes = await http()
        .post(`/api/sessions/${classroomId}/end`)
        .set('Origin', webOrigin)
        .set('Cookie', tchCookie)
        .expect(200);
      expect(endRes.body).toMatchObject({
        classroomState: 'ENDED',
        networkState: 'RESTORED',
      });

      const afterRules = (await adguardClient.getFilteringStatus()).userRules;
      expect(afterRules).toContain(sentinelRule);
      expect(afterRules).not.toContain(`||${blockedDomain}^`);
      expect(afterRules).not.toContain(`@@||${allowedDomain}^`);

      // Live DNS confirms previously blocked domain resolves again.
      const restoredDnsCheck =
        await dnsVerifier.verifyAllowedException(blockedDomain);
      expect(restoredDnsCheck.passed).toBe(true);
    }, 30_000);
  },
);
