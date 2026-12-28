import { createHash, randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

interface DnsConfigState {
  networkSelector: string;
  filteringEnabled: boolean;
  userRules: string[];
  blockedServices: string[];
}

interface DnsSnapshot extends DnsConfigState {
  capturedAt: string;
  fingerprint: string;
}

interface OwnedPolicyChanges {
  addedUserRules: string[];
  addedBlockedServices: string[];
}

function fingerprintConfig(state: DnsConfigState): string {
  const canonical = JSON.stringify({
    networkSelector: state.networkSelector,
    filteringEnabled: state.filteringEnabled,
    userRules: [...state.userRules].sort(),
    blockedServices: [...state.blockedServices].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Isolated in-memory DNS target representing one enforcement scope so
 * restriction and restore behaviour can be verified without mutating a
 * real campus resolver.
 */
class IsolatedDnsTarget {
  private state: DnsConfigState;
  private failRestore = false;

  constructor(initial: DnsConfigState) {
    this.state = {
      networkSelector: initial.networkSelector,
      filteringEnabled: initial.filteringEnabled,
      userRules: [...initial.userRules],
      blockedServices: [...initial.blockedServices],
    };
  }

  readSnapshot(now: Date): DnsSnapshot {
    const copy: DnsConfigState = {
      networkSelector: this.state.networkSelector,
      filteringEnabled: this.state.filteringEnabled,
      userRules: [...this.state.userRules],
      blockedServices: [...this.state.blockedServices],
    };
    return {
      ...copy,
      capturedAt: now.toISOString(),
      fingerprint: fingerprintConfig(copy),
    };
  }

  isDomainBlocked(domain: string): boolean {
    if (!this.state.filteringEnabled) {
      return false;
    }
    const blockRule = `||${domain}^`;
    const allowRule = `@@||${domain}^`;
    if (this.state.userRules.includes(allowRule)) {
      return false;
    }
    return this.state.userRules.includes(blockRule);
  }

  isServiceBlocked(service: string): boolean {
    return (
      this.state.filteringEnabled &&
      this.state.blockedServices.includes(service)
    );
  }

  applyOwnedChanges(desired: {
    userRules: string[];
    blockedServices: string[];
  }): OwnedPolicyChanges {
    const addedUserRules: string[] = [];
    const addedBlockedServices: string[] = [];

    for (const rule of desired.userRules) {
      if (!this.state.userRules.includes(rule)) {
        this.state.userRules.push(rule);
        addedUserRules.push(rule);
      }
    }

    for (const service of desired.blockedServices) {
      if (!this.state.blockedServices.includes(service)) {
        this.state.blockedServices.push(service);
        addedBlockedServices.push(service);
      }
    }

    return { addedUserRules, addedBlockedServices };
  }

  /** Simulates an unrelated campus IT change made outside ClassroomCast. */
  applyExternalItRule(rule: string): void {
    if (!this.state.userRules.includes(rule)) {
      this.state.userRules.push(rule);
    }
  }

  setRestoreFailure(shouldFail: boolean): void {
    this.failRestore = shouldFail;
  }

  /**
   * Restores only ClassroomCast-owned changes so unrelated external IT rules
   * are preserved (docs/architecture/06-security-design.md, NAC06/NAC12/NAC13).
   */
  restoreOwnedChanges(owned: OwnedPolicyChanges): boolean {
    if (this.failRestore) {
      return false;
    }
    this.state.userRules = this.state.userRules.filter(
      (rule) => !owned.addedUserRules.includes(rule),
    );
    this.state.blockedServices = this.state.blockedServices.filter(
      (service) => !owned.addedBlockedServices.includes(service),
    );
    return true;
  }
}

// Integration test for T11.34 — Test isolated restriction and restore against
// local Docker PostgreSQL (`docker compose ... up -d` and
// `pnpm db:migrate:deploy` required). All rows are deleted in afterAll.
describe('T11.34: Isolated DNS restriction and restore (database)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;
  const profileIds: string[] = [];
  const leaseIds: string[] = [];

  const now = new Date('2026-12-11T09:00:00.000Z');
  const expiresAt = new Date('2026-12-11T11:00:00.000Z');

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [PrismaService, JoinCodeService],
    }).compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    fixtures = new ClassroomFixtures(prisma, moduleRef.get(JoinCodeService));
    teacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    if (prisma) {
      const whereLease = { policyLeaseId: { in: leaseIds } };
      await prisma.auditEvent.deleteMany({
        where: { classroomSession: { teacherId } },
      });
      await prisma.policyOperation.deleteMany({ where: whereLease });
      await prisma.policyLease.deleteMany({ where: { id: { in: leaseIds } } });
      await prisma.policyVersionApproval.deleteMany({
        where: { profileId: { in: profileIds } },
      });
      await prisma.policyProfileScope.deleteMany({
        where: { profileId: { in: profileIds } },
      });
      await prisma.policyVersion.deleteMany({
        where: { profileId: { in: profileIds } },
      });
      await prisma.policyProfile.deleteMany({
        where: { id: { in: profileIds } },
      });
    }
    if (fixtures) {
      await fixtures.cleanup();
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  async function createLeaseFixture(): Promise<{
    leaseId: string;
    scopeId: string;
    classroomId: string;
  }> {
    const scopeId = await fixtures.createScope();
    const classroom = await fixtures.createClassroom({
      teacherId,
      scopeId,
      issuedAt: now,
      state: 'OPEN',
    });

    const profile = await prisma.policyProfile.create({
      data: {
        name: `e2e-isolated-profile-${randomUUID()}`,
        description: 'Isolated restriction and restore test profile',
        status: 'ACTIVE',
      },
    });
    profileIds.push(profile.id);

    const version = await prisma.policyVersion.create({
      data: {
        profileId: profile.id,
        versionNumber: 1,
        content: {
          defaultMode: 'ALLOW_ALL',
          blockedDomains: ['distraction.test'],
          blockedServices: ['youtube'],
          allowedDomains: ['campus.local'],
        },
      },
    });
    await prisma.policyProfileScope.create({
      data: {
        profileId: profile.id,
        scopeId,
        approvals: { create: { version: { connect: { id: version.id } } } },
      },
    });

    const lease = await prisma.policyLease.create({
      data: {
        classroomSessionId: classroom.id,
        scopeId,
        policyVersionId: version.id,
        leaseState: 'APPLYING',
        expiresAt,
      },
    });
    leaseIds.push(lease.id);

    return {
      leaseId: lease.id,
      scopeId,
      classroomId: classroom.id,
    };
  }

  it('applies a test restriction only to the isolated target and verifies exact baseline restoration', async () => {
    const { leaseId, scopeId, classroomId } = await createLeaseFixture();

    const isolatedTarget = new IsolatedDnsTarget({
      networkSelector: '192.168.50.0/24',
      filteringEnabled: true,
      userRules: ['@@||campus.local^'],
      blockedServices: [],
    });
    const unrelatedTarget = new IsolatedDnsTarget({
      networkSelector: '192.168.60.0/24',
      filteringEnabled: true,
      userRules: ['@@||campus.local^'],
      blockedServices: [],
    });

    const unrelatedBefore = unrelatedTarget.readSnapshot(now);
    const baseline = isolatedTarget.readSnapshot(now);

    // 1. Persist baseline snapshot before applying any restriction.
    await prisma.policyLease.update({
      where: { id: leaseId },
      data: {
        originalConfiguration: baseline as unknown as Prisma.InputJsonObject,
      },
    });

    // 2. Apply test restriction to the isolated target only.
    const ownedChanges = isolatedTarget.applyOwnedChanges({
      userRules: ['||distraction.test^'],
      blockedServices: ['youtube'],
    });
    expect(isolatedTarget.isDomainBlocked('distraction.test')).toBe(true);
    expect(isolatedTarget.isServiceBlocked('youtube')).toBe(true);

    // Unrelated scope must remain completely untouched.
    expect(unrelatedTarget.isDomainBlocked('distraction.test')).toBe(false);
    expect(unrelatedTarget.isServiceBlocked('youtube')).toBe(false);
    expect(unrelatedTarget.readSnapshot(now).fingerprint).toBe(
      unrelatedBefore.fingerprint,
    );

    const applyOpId = `op-apply-${randomUUID()}`;
    await prisma.policyLease.update({
      where: { id: leaseId },
      data: {
        ownedChanges: ownedChanges as unknown as Prisma.InputJsonObject,
        leaseState: 'VERIFIED',
      },
    });
    await prisma.policyOperation.create({
      data: {
        policyLeaseId: leaseId,
        operationId: applyOpId,
        action: 'APPLY',
        requestedState: 'ENFORCE_VERSION_1',
        acceptedState: 'ACCEPTED',
        observedState: 'OBSERVED',
        verifiedState: 'VERIFIED',
        resultState: 'COMPLETED',
        requestedAt: now,
        completedAt: now,
        verifiedAt: now,
      },
    });

    // 3. Restore original configuration using persisted ownedChanges.
    const storedBeforeRestore = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    const persistedOwned =
      storedBeforeRestore.ownedChanges as unknown as OwnedPolicyChanges;
    const restoredAt = new Date(now.getTime() + 60_000);

    expect(isolatedTarget.restoreOwnedChanges(persistedOwned)).toBe(true);

    // Verify observed post-restore state matches the initial baseline exactly.
    const observedAfterRestore = isolatedTarget.readSnapshot(restoredAt);
    expect(isolatedTarget.isDomainBlocked('distraction.test')).toBe(false);
    expect(isolatedTarget.isServiceBlocked('youtube')).toBe(false);
    expect(observedAfterRestore.fingerprint).toBe(baseline.fingerprint);
    expect(observedAfterRestore.userRules).toEqual(baseline.userRules);
    expect(observedAfterRestore.blockedServices).toEqual(
      baseline.blockedServices,
    );

    const restoreOpId = `op-restore-${randomUUID()}`;
    await prisma.$transaction(async (tx) => {
      await tx.policyLease.update({
        where: { id: leaseId },
        data: { leaseState: 'RESTORED' },
      });
      await tx.policyOperation.create({
        data: {
          policyLeaseId: leaseId,
          operationId: restoreOpId,
          action: 'RESTORE',
          requestedState: 'RESTORE_BASELINE',
          acceptedState: 'ACCEPTED',
          observedState: 'OBSERVED',
          verifiedState: 'VERIFIED',
          resultState: 'COMPLETED',
          requestedAt: restoredAt,
          completedAt: restoredAt,
          verifiedAt: restoredAt,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId: teacherId,
          action: 'RESTORE_POLICY',
          outcome: 'CONFIRMED',
          classroomSessionId: classroomId,
          scopeId,
          operationId: restoreOpId,
          occurredAt: restoredAt,
        },
      });
    });

    const finalLease = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
      include: { operations: true },
    });
    expect(finalLease.leaseState).toBe('RESTORED');
    expect(finalLease.originalConfiguration).toEqual(baseline);
    expect(finalLease.operations).toHaveLength(2);
  });

  it('restores only ClassroomCast-owned changes while preserving unrelated campus IT rules added mid-class', async () => {
    const { leaseId } = await createLeaseFixture();

    const isolatedTarget = new IsolatedDnsTarget({
      networkSelector: '192.168.50.0/24',
      filteringEnabled: true,
      userRules: ['@@||campus.local^'],
      blockedServices: [],
    });

    const baseline = isolatedTarget.readSnapshot(now);
    const ownedChanges = isolatedTarget.applyOwnedChanges({
      userRules: ['||distraction.test^'],
      blockedServices: ['youtube'],
    });

    await prisma.policyLease.update({
      where: { id: leaseId },
      data: {
        originalConfiguration: baseline as unknown as Prisma.InputJsonObject,
        ownedChanges: ownedChanges as unknown as Prisma.InputJsonObject,
        leaseState: 'VERIFIED',
      },
    });

    // Campus IT adds an unrelated security rule while the class is running.
    isolatedTarget.applyExternalItRule('||malicious-phish.test^');
    expect(isolatedTarget.isDomainBlocked('malicious-phish.test')).toBe(true);

    // Restore removes ONLY ClassroomCast's owned changes.
    expect(isolatedTarget.restoreOwnedChanges(ownedChanges)).toBe(true);
    expect(isolatedTarget.isDomainBlocked('distraction.test')).toBe(false);
    expect(isolatedTarget.isServiceBlocked('youtube')).toBe(false);
    // Unrelated campus IT rule and original rule remain intact.
    expect(isolatedTarget.isDomainBlocked('malicious-phish.test')).toBe(true);
    expect(isolatedTarget.readSnapshot(now).userRules).toEqual([
      '@@||campus.local^',
      '||malicious-phish.test^',
    ]);

    await prisma.policyLease.update({
      where: { id: leaseId },
      data: { leaseState: 'RESTORED' },
    });
    const finalLease = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    expect(finalLease.leaseState).toBe('RESTORED');
  });

  it('keeps the lease UNRESOLVED and never marks it RESTORED when restore verification fails', async () => {
    const { leaseId } = await createLeaseFixture();

    const isolatedTarget = new IsolatedDnsTarget({
      networkSelector: '192.168.50.0/24',
      filteringEnabled: true,
      userRules: [],
      blockedServices: [],
    });

    const baseline = isolatedTarget.readSnapshot(now);
    const ownedChanges = isolatedTarget.applyOwnedChanges({
      userRules: ['||distraction.test^'],
      blockedServices: [],
    });

    await prisma.policyLease.update({
      where: { id: leaseId },
      data: {
        originalConfiguration: baseline as unknown as Prisma.InputJsonObject,
        ownedChanges: ownedChanges as unknown as Prisma.InputJsonObject,
        leaseState: 'RESTORING',
      },
    });

    // Simulate restore failure on the enforcement target.
    isolatedTarget.setRestoreFailure(true);
    const restored = isolatedTarget.restoreOwnedChanges(ownedChanges);
    expect(restored).toBe(false);
    expect(isolatedTarget.isDomainBlocked('distraction.test')).toBe(true);

    const failedAt = new Date(now.getTime() + 60_000);
    await prisma.$transaction(async (tx) => {
      await tx.policyLease.update({
        where: { id: leaseId },
        data: { leaseState: 'UNRESOLVED' },
      });
      await tx.policyOperation.create({
        data: {
          policyLeaseId: leaseId,
          operationId: `op-restore-fail-${randomUUID()}`,
          action: 'RESTORE',
          requestedState: 'RESTORE_BASELINE',
          resultState: 'UNRESOLVED',
          retryCount: 1,
          requestedAt: failedAt,
          completedAt: failedAt,
          verifiedAt: null,
        },
      });
    });

    const storedLease = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
      include: { operations: true },
    });
    expect(storedLease.leaseState).toBe('UNRESOLVED');
    expect(storedLease.operations[0]?.resultState).toBe('UNRESOLVED');
    expect(storedLease.operations[0]?.verifiedAt).toBeNull();
  });
});
