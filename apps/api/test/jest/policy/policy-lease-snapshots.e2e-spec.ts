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
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';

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
  let isolated: IsolatedPolicySchema;
  let expectedTargetState: 'UNRESOLVED' | null;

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
      // A restricted class cannot open before D04, and APPLY is refused while
      // another classroom is open on the shared target.
      data: { policyProfileId: profile.id, classroomState: 'CREATED' },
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

  beforeEach(async () => {
    isolated = new IsolatedPolicySchema();
    await isolated.create();
    expectedTargetState = null;
    fakeAdGuard.reset();
    profileIds.length = 0;
    scopeIds.length = 0;
    process.env.ADGUARD_DNS_HOST = '127.0.0.1';
    process.env.POLICY_MAX_AUTO_RETRIES = '1';
    app = await startApi();
    db = app.get(PrismaService);
    policy = app.get(PolicyOperationService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    userId = await fixtures.createTeacher();
    expect(await db.policyTargetOwnership.count()).toBe(0);
    expect(await db.policyLease.count()).toBe(0);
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

  describe('exclusive lease (T16.77)', () => {
    it('coordinates two different scopes through one real PostgreSQL target', async () => {
      const firstScope = await createScope();
      const secondScope = await createScope();
      const firstClass = await createClass(firstScope, {
        blockedDomains: ['first-scope.test'],
      });
      const secondClass = await createClass(secondScope, {
        blockedDomains: ['second-scope.test'],
      });
      let signalStarted!: () => void;
      let releaseWrite!: () => void;
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      const released = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
      fakeAdGuard.beforeNextSetRules = async () => {
        signalStarted();
        await released;
      };
      const firstApply = policy.applyPolicy(userId, firstScope, {
        classroomSessionId: firstClass,
        operationId: 'shared-target-first',
      });
      await started;
      try {
        await expect(
          policy.applyPolicy(userId, secondScope, {
            classroomSessionId: secondClass,
            operationId: 'shared-target-second',
          }),
        ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      } finally {
        releaseWrite();
        await firstApply;
      }
      await expect(
        policy.applyPolicy(userId, secondScope, {
          classroomSessionId: secondClass,
          operationId: 'shared-target-second',
        }),
      ).rejects.toMatchObject({ response: { code: 'SCOPE_LEASE_CONFLICT' } });
      await policy.restorePolicy(userId, firstScope);
      const second = await policy.applyPolicy(userId, secondScope, {
        classroomSessionId: secondClass,
        operationId: 'shared-target-second',
      });
      expect(second.lease.leaseState).toBe('VERIFIED');
      expect(
        (await policy.restorePolicy(userId, secondScope)).lease.leaseState,
      ).toBe('RESTORED');
    });

    it('grants one lease when several applies compete for a scope', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['race.test'],
      });

      let signalStarted!: () => void;
      let releaseWrite!: () => void;
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      const released = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
      fakeAdGuard.beforeNextSetRules = async () => {
        signalStarted();
        await released;
      };
      const first = policy.applyPolicy(userId, scopeId, {
        classroomSessionId,
        operationId: randomUUID(),
      });
      await started;
      try {
        const results = await Promise.allSettled(
          Array.from({ length: 4 }, () =>
            policy.applyPolicy(userId, scopeId, {
              classroomSessionId,
              operationId: randomUUID(),
            }),
          ),
        );
        expect(results).toHaveLength(4);
        for (const result of results) {
          expect(result.status).toBe('rejected');
          if (result.status === 'rejected') {
            expect(result.reason).toMatchObject({
              status: 409,
              response: {
                code: 'ADGUARD_TARGET_BUSY',
                message: 'The AdGuard target is owned or requires recovery',
              },
            });
          }
        }
      } finally {
        releaseWrite();
        await first;
      }
      expect(await db.policyLease.count({ where: { scopeId } })).toBe(1);
      expect(fakeAdGuard.userRules).toEqual([...CAMPUS_RULES, '||race.test^']);
      expect(
        (await policy.restorePolicy(userId, scopeId)).lease.leaseState,
      ).toBe('RESTORED');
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
      expectedTargetState = 'UNRESOLVED';
      await endClass(first);
      fakeAdGuard.failNextSetRulesCount = 0;

      const second = await createClass(scopeId, {
        blockedDomains: ['second.test'],
      });
      await expect(
        policy.applyPolicy(userId, scopeId, { classroomSessionId: second }),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      expect(fakeAdGuard.userRules).not.toContain('||second.test^');
    });

    it('requires restoration before another authorized scope can apply', async () => {
      const [a, b] = [await createScope(), await createScope()];
      const aClass = await createClass(a, { blockedDomains: ['a.test'] });
      const bClass = await createClass(b, { blockedDomains: ['b.test'] });
      const ungranted = await fixtures.createTeacher();
      await expect(
        policy.applyPolicy(ungranted, b, { classroomSessionId: bClass }),
      ).rejects.toMatchObject({ response: { code: 'SCOPE_ACCESS_DENIED' } });
      await policy.applyPolicy(userId, a, {
        classroomSessionId: aClass,
      });
      await expect(
        policy.applyPolicy(userId, b, { classroomSessionId: bClass }),
      ).rejects.toMatchObject({ response: { code: 'SCOPE_LEASE_CONFLICT' } });
      expect((await policy.restorePolicy(userId, a)).lease.leaseState).toBe(
        'RESTORED',
      );
      const other = await policy.applyPolicy(userId, b, {
        classroomSessionId: bClass,
      });
      expect(other.lease.leaseState).toBe('VERIFIED');
      expect((await policy.restorePolicy(userId, b)).lease.leaseState).toBe(
        'RESTORED',
      );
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
      expect(
        (await policy.restorePolicy(userId, scopeId)).lease.leaseState,
      ).toBe('RESTORED');
    });

    it('keeps ownership after a write until the first API process finishes', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['crash.test'],
      });
      let signalLanded!: () => void;
      let releaseWrite!: () => void;
      const landed = new Promise<void>((resolve) => {
        signalLanded = resolve;
      });
      const released = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
      fakeAdGuard.afterNextSetRules = async () => {
        signalLanded();
        await released;
      };
      const applying = policy.applyPolicy(userId, scopeId, {
        classroomSessionId,
      });
      await landed;
      expect(fakeAdGuard.userRules).toContain('||crash.test^');

      const restarted = await startApi();
      try {
        await expect(
          restarted.get(PolicyOperationService).restorePolicy(userId, scopeId),
        ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      } finally {
        releaseWrite();
        await applying;
        await restarted.close();
      }
      expect(
        (await policy.restorePolicy(userId, scopeId)).lease.leaseState,
      ).toBe('RESTORED');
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

      // Restoration is blocked while the new apply is reading its baseline.
      fakeAdGuard.duringNextRulesRead = async () => {
        await expect(
          policy.restorePolicy(userId, scopeId),
        ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      };
      await expect(
        policy.applyPolicy(userId, scopeId, { classroomSessionId: second }),
      ).rejects.toMatchObject({
        response: { code: 'SCOPE_LEASE_CONFLICT' },
      });
      await policy.restorePolicy(userId, scopeId);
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
      await policy.restorePolicy(userId, scopeId);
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
      expect(
        (await policy.restorePolicy(userId, scopeId)).lease.leaseState,
      ).toBe('RESTORED');
    });

    it('keeps an ambiguous apply quarantined and refuses replay or reconciliation', async () => {
      const scopeId = await createScope();
      const classroomSessionId = await createClass(scopeId, {
        blockedDomains: ['repeat.test'],
      });
      const operationId = randomUUID();
      const request = { classroomSessionId, operationId };

      fakeAdGuard.failNextSetRulesCount = 5;
      const failed = await policy.applyPolicy(userId, scopeId, request);
      const leaseId = failed.lease.id;
      expect(failed.lease.leaseState).toBe('UNRESOLVED');
      expectedTargetState = 'UNRESOLVED';
      expect((await savedChanges(leaseId))[0].applied).toBeNull();
      const calls = fakeAdGuard.setRulesCalls;
      fakeAdGuard.failNextSetRulesCount = 0;
      await expect(
        policy.reconcilePolicy(userId, scopeId, { retry: false }),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      await expect(
        policy.applyPolicy(userId, scopeId, request),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      expect(fakeAdGuard.setRulesCalls).toBe(calls);
      expect(fakeAdGuard.userRules).not.toContain('||repeat.test^');
      expect((await savedChanges(leaseId))[0].applied).toBeNull();
      expect((await savedBaseline(leaseId)).userRules).toEqual(CAMPUS_RULES);
    });
  });
});
