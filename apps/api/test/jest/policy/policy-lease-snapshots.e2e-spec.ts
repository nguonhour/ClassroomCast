import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types';
import type {
  ObservedConfiguration,
  OwnedChange,
  OwnedChanges,
} from '@classroomcast/shared';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PolicyOperationService } from '../../../src/modules/policy-enforcement/policy-operation.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';

const CAMPUS_RULES = ['@@||school.local^', '||preexisting-malware.test^'];

describe('Policy lease and saved settings (T16.77, T16.79, T16.87)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let policy: PolicyOperationService;
  let fixtures: ClassroomFixtures;
  let userId: string;
  const fakeAdGuard = new FakeAdGuardServer();
  const profileIds: string[] = [];
  const scopeIds: string[] = [];

  async function startApi(): Promise<INestApplication<App>> {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AdGuardClient)
      .useValue(fakeAdGuard.asClient())
      .overrideProvider(DNS_RESOLVER_EXECUTOR)
      .useValue(fakeAdGuard.asDnsExecutor())
      .compile();
    const instance = mod.createNestApplication<INestApplication<App>>();
    await instance.init();
    return instance;
  }

  async function createScope(): Promise<string> {
    const scopeId = await fixtures.createScope();
    scopeIds.push(scopeId);
    await db.userScopeGrant.create({
      data: { userId, scopeId, grantedBy: userId },
    });
    return scopeId;
  }

  async function createClass(
    scopeId: string,
    rules: { blockedDomains?: string[]; blockedServices?: string[] },
  ): Promise<string> {
    const profile = await db.policyProfile.create({
      data: {
        name: `e2e-lease-${randomUUID()}`,
        status: 'ACTIVE',
        versions: {
          create: {
            versionNumber: 1,
            content: {
              defaultMode: 'ALLOW_ALL',
              blockedDomains: [],
              allowedDomains: [],
              ...rules,
            },
          },
        },
      },
    });
    const version = await db.policyVersion.findFirstOrThrow({
      where: { profileId: profile.id },
    });

    profileIds.push(profile.id);

    await db.policyProfileScope.create({
      data: {
        profileId: profile.id,
        scopeId,
        approvals: { create: { version: { connect: { id: version.id } } } },
      },
    });
    const classroom = await fixtures.createClassroom({
      teacherId: userId,
      scopeId,
      issuedAt: new Date(),
    });
    await db.classroomSession.update({
      where: { id: classroom.id },
      data: { policyProfileId: profile.id },
    });
    return classroom.id;
  }

  const endClass = (id: string) =>
    db.classroomSession.update({
      where: { id },
      data: { classroomState: 'ENDED', endedAt: new Date() },
    });

  async function savedChanges(leaseId: string): Promise<OwnedChange[]> {
    const lease = await db.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    return (lease.ownedChanges as unknown as OwnedChanges).changes;
  }

  async function savedBaseline(leaseId: string) {
    const lease = await db.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    return lease.originalConfiguration as unknown as ObservedConfiguration;
  }

  beforeAll(async () => {
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    process.env.POLICY_MAX_AUTO_RETRIES = '1';
    app = await startApi();
    db = app.get(PrismaService);
    policy = app.get(PolicyOperationService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    userId = await fixtures.createTeacher();
  });

  beforeEach(() => fakeAdGuard.reset());

  afterAll(async () => {
    try {
      if (db) {
        const scopeId = { in: scopeIds };
        await db.auditEvent.deleteMany({ where: { scopeId } });
        await db.policyOperation.deleteMany({
          where: { policyLease: { scopeId } },
        });
        await db.policyLease.deleteMany({ where: { scopeId } });
        await db.userScopeGrant.deleteMany({ where: { scopeId } });
        await db.policyVersionApproval.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await db.policyProfileScope.deleteMany({
          where: { profileId: { in: profileIds } },
        });
        await fixtures.cleanup();
        const profileId = { in: profileIds };
        await db.policyVersion.deleteMany({ where: { profileId } });
        await db.policyProfile.deleteMany({ where: { id: profileId } });
      }
    } finally {
      await app?.close();
    }
  });

  describe('exclusive lease (T16.77)', () => {
    it('grants one lease when several applies compete for a scope', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['race.test'],
      });

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          policy.applyPolicy(userId, scopeId, {
            classroomSessionId,
            operationId: randomUUID(),
          }),
        ),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const result of results) {
        if (result.status === 'rejected') {
          expect(result.reason).toMatchObject({
            response: { code: 'SCOPE_LEASE_CONFLICT' },
          });
        }
      }
      expect(await db.policyLease.count({ where: { scopeId } })).toBe(1);
      expect(fakeAdGuard.userRules).toEqual([...CAMPUS_RULES, '||race.test^']);
    });

    it('refuses the next class while the previous restore is unresolved', async () => {
      const scopeId = await createScope();
      const first = await createClass(scopeId, {
        blockedDomains: ['first.test'],
      });
      await policy.applyPolicy(userId, scopeId, { classroomSessionId: first });
      fakeAdGuard.failNextSetRulesCount = 5;
      const failed = await policy.restorePolicy(userId, scopeId);
      expect(failed.lease.leaseState).toBe('UNRESOLVED');
      await endClass(first);
      fakeAdGuard.failNextSetRulesCount = 0;

      const second = await createClass(scopeId, {
        blockedDomains: ['second.test'],
      });
      await expect(
        policy.applyPolicy(userId, scopeId, { classroomSessionId: second }),
      ).rejects.toMatchObject({ response: { code: 'SCOPE_LEASE_CONFLICT' } });
      expect(fakeAdGuard.userRules).not.toContain('||second.test^');
    });

    it('lets different scopes hold leases at the same time', async () => {
      const [a, b] = [await createScope(), await createScope()];
      await policy.applyPolicy(userId, a, {
        classroomSessionId: await createClass(a, {
          blockedDomains: ['a.test'],
        }),
      });
      const other = await policy.applyPolicy(userId, b, {
        classroomSessionId: await createClass(b, {
          blockedDomains: ['b.test'],
        }),
      });
      expect(other.lease.leaseState).toBe('VERIFIED');
    });
  });

  describe('baseline and desired snapshots (T16.79)', () => {
    it('saves both documents before the first write to AdGuard', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['saved-first.test'],
      });
      let atFirstWrite: Awaited<ReturnType<typeof db.policyLease.findFirst>> =
        null;
      fakeAdGuard.beforeNextSetRules = async () => {
        atFirstWrite = await db.policyLease.findFirst({ where: { scopeId } });
      };

      await policy.applyPolicy(userId, scopeId, { classroomSessionId });

      expect(atFirstWrite).toMatchObject({
        originalConfiguration: { schemaVersion: 1, userRules: CAMPUS_RULES },
        ownedChanges: {
          schemaVersion: 1,
          changes: [
            { kind: 'USER_RULE', value: '||saved-first.test^', applied: null },
          ],
        },
      });
    });

    it('restores the original settings from a new API process after a crash mid-apply', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['crash.test'],
      });
      // The write lands, then the first process never gets any further.
      await new Promise<void>((landed) => {
        fakeAdGuard.afterNextSetRules = () => {
          landed();
          return new Promise<void>(() => undefined);
        };
        void policy.applyPolicy(userId, scopeId, { classroomSessionId });
      });
      expect(fakeAdGuard.userRules).toContain('||crash.test^');

      const restarted = await startApi();
      try {
        const restored = await restarted
          .get(PolicyOperationService)
          .restorePolicy(userId, scopeId);
        expect(restored.lease.leaseState).toBe('RESTORED');
      } finally {
        await restarted.close();
      }
      expect(fakeAdGuard.userRules).toEqual(CAMPUS_RULES);
    });

    it('does not save the previous class’s rules as the original settings', async () => {
      const scopeId = await createScope();
      const first = await createClass(scopeId, {
        blockedDomains: ['shared.test', 'first-only.test'],
      });
      await policy.applyPolicy(userId, scopeId, { classroomSessionId: first });
      await endClass(first);
      const second = await createClass(scopeId, {
        blockedDomains: ['second-only.test', 'shared.test'],
      });

      // The second class reads AdGuard, and the first class's restore finishes
      // before that slow read returns.
      fakeAdGuard.duringNextRulesRead = async () => {
        const restored = await policy.restorePolicy(userId, scopeId);
        expect(restored.lease.leaseState).toBe('RESTORED');
      };
      await expect(
        policy.applyPolicy(userId, scopeId, { classroomSessionId: second }),
      ).rejects.toMatchObject({
        response: { code: 'SCOPE_CHANGED_DURING_APPLY' },
      });
      expect(fakeAdGuard.userRules).toEqual(CAMPUS_RULES);

      // Trying again reads the real original settings.
      const retried = await policy.applyPolicy(userId, scopeId, {
        classroomSessionId: second,
      });
      expect(retried.lease.leaseState).toBe('VERIFIED');
      expect((await savedBaseline(retried.lease.id)).userRules).toEqual(
        CAMPUS_RULES,
      );
      expect(fakeAdGuard.userRules).toContain('||shared.test^');
    });
  });

  describe('owned changes (T16.87)', () => {
    it('records what was applied and never claims a rule campus IT already had', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['ours.test', 'preexisting-malware.test'],
        blockedServices: ['youtube', 'tiktok'],
      });

      const applied = await policy.applyPolicy(userId, scopeId, {
        classroomSessionId,
      });

      expect(await savedChanges(applied.lease.id)).toEqual([
        { kind: 'USER_RULE', value: '||ours.test^', applied: true },
        { kind: 'BLOCKED_SERVICE', value: 'youtube', applied: true },
      ]);
    });

    it('still removes our rules when a repeated apply lands but is never confirmed', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['repeat.test'],
      });
      const operationId = randomUUID();
      const request = { classroomSessionId, operationId };

      // The first try fails, and a check records that nothing was applied.
      fakeAdGuard.failNextSetRulesCount = 5;
      const failed = await policy.applyPolicy(userId, scopeId, request);
      const leaseId = failed.lease.id;
      await policy.reconcilePolicy(userId, scopeId, { retry: false });
      expect((await savedChanges(leaseId))[0].applied).toBe(false);

      // The same request is repeated. The write lands, then AdGuard goes away.
      fakeAdGuard.failNextSetRulesCount = 0;
      fakeAdGuard.afterNextSetRules = () => {
        fakeAdGuard.unreachable = true;
        return Promise.resolve();
      };
      await policy.applyPolicy(userId, scopeId, request);
      expect(fakeAdGuard.userRules).toContain('||repeat.test^');
      expect((await savedChanges(leaseId))[0].applied).toBeNull();
      expect((await savedBaseline(leaseId)).userRules).toEqual(CAMPUS_RULES);

      fakeAdGuard.unreachable = false;
      const restored = await policy.restorePolicy(userId, scopeId);
      expect(restored.lease.leaseState).toBe('RESTORED');
      expect(fakeAdGuard.userRules).toEqual(CAMPUS_RULES);
    });
  });
});
