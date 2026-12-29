import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ObservedConfiguration,
  OwnedChanges,
} from '@classroomcast/shared';
import type { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { AdGuardClient } from '../../../src/adapters/adguard/adguard.client';
import { DNS_RESOLVER_EXECUTOR } from '../../../src/adapters/adguard/dns-verification.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomManagementService } from '../../../src/modules/classroom/classroom-management.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PolicyOperationService } from '../../../src/modules/policy-enforcement/policy-operation.service';
import { PolicyRecoveryService } from '../../../src/modules/policy-enforcement/policy-recovery.service';
import { PolicyRecoveryInspectionService } from '../../../src/modules/policy-enforcement/policy-recovery-inspection.service';
import { PolicyRecoveryDecisionService } from '../../../src/modules/policy-enforcement/policy-recovery-decision.service';
import { PolicyRecoveryPreflightService } from '../../../src/modules/policy-enforcement/policy-recovery-preflight.service';
import { PolicyRecoveryExecutionService } from '../../../src/modules/policy-enforcement/policy-recovery-execution.service';
import { PolicyRecoveryVerificationService } from '../../../src/modules/policy-enforcement/policy-recovery-verification.service';
import { PolicyRecoveryFinalizationService } from '../../../src/modules/policy-enforcement/policy-recovery-finalization.service';
import { ADGUARD_MVP_TARGET } from '../../../src/modules/policy-enforcement/policy-target';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';
import { FakeAdGuardServer } from '../../fixtures/fake-adguard-server';
import { IsolatedPolicySchema } from '../../fixtures/isolated-policy-schema';
import { assignNetRole } from '../../fixtures/staff-role';

const CAMPUS_RULES = ['@@||school.local^', '||preexisting-malware.test^'];
const CAMPUS_RULE = '||preexisting-malware.test^';
const ADMIN_RULE = '||admin-during-class.test^';

/**
 * Accepted MVP behaviour of the single shared AdGuard target: every scope
 * writes the same global configuration and only one policy lease may be
 * active. Classroom A (scope X) is left UNRESOLVED by a failed restore and is
 * recovered; classroom B (scope Y) runs at the same time.
 */
describe('Shared AdGuard target during recovery (PostgreSQL, fake AdGuard)', () => {
  const fake = new FakeAdGuardServer();
  let isolated: IsolatedPolicySchema;
  let app: INestApplication<App>;
  let db: PrismaService;
  let fixtures: ClassroomFixtures;
  let userId: string;
  let scopeX: string;
  let scopeY: string;
  const actor = () => ({ id: userId, roles: ['NET'] as const });
  const code = (value: string) => ({ response: { code: value } });
  const writes = () => fake.setRulesCalls + fake.updateServicesCalls;

  beforeEach(async () => {
    isolated = new IsolatedPolicySchema();
    await isolated.create();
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
    app = mod.createNestApplication<INestApplication<App>>();
    await app.init();
    db = app.get(PrismaService);
    fixtures = new ClassroomFixtures(db, app.get(JoinCodeService));
    userId = await fixtures.createTeacher();
    await assignNetRole(db, userId);
    scopeX = await createScope();
    scopeY = await createScope();
  }, 60000);

  afterEach(async () => {
    await app?.close();
    await isolated?.dispose();
  }, 60000);

  async function createScope(): Promise<string> {
    const scope = await db.enforcementScope.create({
      data: {
        name: `shared-${randomUUID()}`,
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

  async function createProfile(blockedDomains: string[]): Promise<string> {
    const profile = await db.policyProfile.create({
      data: {
        name: `shared-${randomUUID()}`,
        status: 'ACTIVE',
        versions: {
          create: {
            versionNumber: 1,
            content: {
              defaultMode: 'ALLOW_ALL',
              allowedDomains: [],
              blockedDomains,
            },
          },
        },
      },
    });
    return profile.id;
  }

  async function createClass(
    scopeId: string,
    options: { profileId?: string; state?: string } = {},
  ): Promise<string> {
    const classroom = await fixtures.createClassroom({
      teacherId: userId,
      scopeId,
      issuedAt: new Date(),
      state: options.state,
    });
    if (options.profileId) {
      await approveForScope(options.profileId, scopeId);
      await db.classroomSession.update({
        where: { id: classroom.id },
        data: { policyProfileId: options.profileId },
      });
    }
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

  const policy = () => app.get(PolicyOperationService);

  /**
   * Classroom A on scope X applied a profile that overlaps a campus rule,
   * an administrator added a rule during class, the class ended and its
   * restore failed: the lease and the target are UNRESOLVED. Recovery is
   * initiated. Classroom B is CREATED on scope Y without a lease, so its
   * manual restore is allowed (an OPEN class refuses it, D04).
   */
  async function classroomAInRecovery() {
    const classA = await createClass(scopeX, {
      profileId: await createProfile([
        'crash.test',
        'keep.test',
        'preexisting-malware.test',
      ]),
    });
    const applied = await policy().applyPolicy(userId, scopeX, {
      classroomSessionId: classA,
    });
    expect(applied.lease.leaseState).toBe('VERIFIED');
    const leaseA = await db.policyLease.findUniqueOrThrow({
      where: { id: applied.lease.id },
    });
    fake.userRules.push(ADMIN_RULE);
    await db.classroomSession.update({
      where: { id: classA },
      data: { classroomState: 'ENDED', endedAt: new Date() },
    });
    fake.failNextSetRulesCount = 5;
    const failed = await policy().restorePolicy(userId, scopeX);
    expect(failed.lease.leaseState).toBe('UNRESOLVED');
    fake.failNextSetRulesCount = 0;
    const attempt = await app
      .get(PolicyRecoveryService)
      .initiate(actor(), scopeX, {
        previousWorkersStopped: true,
        adguardStoppedAndRestarted: true,
      });
    const classB = await createClass(scopeY, { state: 'CREATED' });
    expect(
      await db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      }),
    ).toMatchObject({
      state: 'UNRESOLVED',
      recoveryAttemptId: attempt.attemptId,
    });
    return { classA, classB, leaseA, attemptId: attempt.attemptId };
  }

  /** Decide each finding, then preflight, execute, verify and finalize. */
  async function recover(
    attemptId: string,
    decide: (value: string) => 'KEEP' | 'REMOVE',
  ) {
    const inspection = await app
      .get(PolicyRecoveryInspectionService)
      .inspect(actor(), scopeX, attemptId);
    for (const finding of inspection.findings)
      await app
        .get(PolicyRecoveryDecisionService)
        .record(actor(), scopeX, attemptId, finding.id, {
          inspectionRevision: inspection.inspectionRevision,
          decision: decide(finding.value),
          reason: 'Reviewed by the network administrator',
        });
    const plan = await app
      .get(PolicyRecoveryPreflightService)
      .preflight(actor(), scopeX, attemptId, inspection.inspectionRevision);
    await app
      .get(PolicyRecoveryExecutionService)
      .execute(actor(), scopeX, attemptId, plan.id);
    await app
      .get(PolicyRecoveryVerificationService)
      .verify(actor(), scopeX, attemptId, plan.id);
    await app
      .get(PolicyRecoveryFinalizationService)
      .finalize(actor(), scopeX, attemptId, plan.id);
    return inspection;
  }

  const removeOnlyCrash = (value: string) =>
    value === '||crash.test^' ? 'REMOVE' : 'KEEP';

  it('1. classroom B on another scope cannot apply while classroom A is recovered', async () => {
    const a = await classroomAInRecovery();
    const before = writes();
    const target = await db.policyTargetOwnership.findUniqueOrThrow({
      where: { targetKey: ADGUARD_MVP_TARGET },
    });
    await expect(
      policy().applyPolicy(userId, scopeY, {
        classroomSessionId: a.classB,
        policyProfileId: await createProfile(['b-class.test']),
      }),
    ).rejects.toMatchObject(code('ADGUARD_TARGET_BUSY'));
    expect(writes()).toBe(before);
    expect(fake.userRules).not.toContain('||b-class.test^');
    expect(await db.policyLease.count({ where: { scopeId: scopeY } })).toBe(0);
    expect(
      await db.policyTargetOwnership.findUniqueOrThrow({
        where: { targetKey: ADGUARD_MVP_TARGET },
      }),
    ).toEqual(target);
  });

  it('2. classroom B scope shows unresolved during recovery and clears after finalization', async () => {
    const a = await classroomAInRecovery();
    const during = await policy().getScopeStatus(userId, scopeY);
    expect(during.lease).toBeNull();
    expect(during.statusFlags.unresolved).toBe(true);
    await recover(a.attemptId, removeOnlyCrash);
    const after = await policy().getScopeStatus(userId, scopeY);
    expect(after.statusFlags.unresolved).toBe(false);
    expect(after.lease).toBeNull();
    // Classroom A's own scope shows its lease as restored.
    expect(
      (await policy().getScopeStatus(userId, scopeX)).statusFlags,
    ).toMatchObject({ restored: true, unresolved: false });
  });

  it('3. recovery removes only approved owned entries; campus and administrator rules remain', async () => {
    const a = await classroomAInRecovery();
    // The profile's campus rule was already in the baseline: never owned.
    const owned = (a.leaseA.ownedChanges as unknown as OwnedChanges).changes;
    expect(owned.map((c) => c.value).sort()).toEqual([
      '||crash.test^',
      '||keep.test^',
    ]);
    const inspection = await recover(a.attemptId, removeOnlyCrash);
    expect(inspection.findings.map((f) => f.value)).not.toContain(CAMPUS_RULE);
    expect(inspection.findings.map((f) => f.value)).not.toContain(ADMIN_RULE);
    // Only the entry approved for removal is gone.
    expect(fake.userRules).toEqual([
      ...CAMPUS_RULES,
      '||keep.test^',
      ADMIN_RULE,
    ]);
    expect(fake.blockedServices.ids).toEqual(['tiktok']);
    expect(await db.policyTargetOwnership.count()).toBe(0);
  });

  it('4. after finalization classroom B applies with a fresh baseline, not A’s snapshot', async () => {
    const a = await classroomAInRecovery();
    await recover(a.attemptId, removeOnlyCrash);
    const live = [...fake.userRules];
    const profileB = await createProfile(['b-class.test']);
    await approveForScope(profileB, scopeY);
    // APPLY enforces only the profile pinned to the class.
    await db.classroomSession.update({
      where: { id: a.classB },
      data: { policyProfileId: profileB },
    });
    const applied = await policy().applyPolicy(userId, scopeY, {
      classroomSessionId: a.classB,
      policyProfileId: profileB,
    });
    expect(applied.lease.leaseState).toBe('VERIFIED');
    const leaseB = await db.policyLease.findUniqueOrThrow({
      where: { id: applied.lease.id },
    });
    const baselineB =
      leaseB.originalConfiguration as unknown as ObservedConfiguration;
    const baselineA = a.leaseA
      .originalConfiguration as unknown as ObservedConfiguration;
    expect(baselineB.userRules).toEqual(live);
    expect(baselineA.userRules).toEqual(CAMPUS_RULES);
    expect(baselineB.userRules).toEqual(
      expect.arrayContaining(['||keep.test^', ADMIN_RULE]),
    );
    expect(
      (leaseB.ownedChanges as unknown as OwnedChanges).changes.map(
        (c) => c.value,
      ),
    ).toEqual(['||b-class.test^']);
    // Restoring B returns the network to B's baseline.
    expect(
      (await policy().restorePolicy(userId, scopeY)).lease.leaseState,
    ).toBe('RESTORED');
    expect(fake.userRules).toEqual(live);
  });

  it('5. a classroom with a profile cannot start while the target is unresolved or recovered', async () => {
    const profileId = await createProfile(['c-class.test']);
    const scopeZ = await createScope();
    const classC = await createClass(scopeZ, { profileId, state: 'CREATED' });
    const classrooms = app.get(ClassroomManagementService);
    const a = await classroomAInRecovery();
    const before = writes();
    await expect(classrooms.start(userId, classC)).rejects.toMatchObject({
      status: 409,
    });
    // Also refused once recovery is abandoned to a plain UNRESOLVED target.
    await db.policyTargetOwnership.update({
      where: { targetKey: ADGUARD_MVP_TARGET },
      data: { recoveryAttemptId: null },
    });
    await expect(classrooms.start(userId, classC)).rejects.toMatchObject({
      status: 409,
    });
    expect(writes()).toBe(before);
    expect(fake.userRules).not.toContain('||c-class.test^');
    expect(
      await db.classroomSession.findUniqueOrThrow({ where: { id: classC } }),
    ).toMatchObject({ classroomState: 'CREATED', openedAt: null });
    expect(await db.policyLease.count({ where: { scopeId: scopeZ } })).toBe(0);
    expect(a.attemptId).toEqual(expect.any(String));
  });
});
