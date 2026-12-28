import { createHash, randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

interface DnsBaselineSnapshot {
  adapterType: string;
  networkSelector: string;
  capturedAt: string;
  filteringEnabled: boolean;
  safeSearchEnabled: boolean;
  blockedServices: string[];
  userRules: string[];
  upstreamDns: string[];
  fingerprint: string;
}

const FORBIDDEN_SECRET_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|authorization|cookie|credential)/i;

function assertNoSecretFields(value: unknown, path = 'root'): void {
  if (!value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertNoSecretFields(item, `${path}[${index}]`),
    );
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_SECRET_KEY_PATTERN.test(key)) {
      throw new Error(
        `Baseline snapshot must never contain secret field "${path}.${key}"`,
      );
    }
    assertNoSecretFields(nested, `${path}.${key}`);
  }
}

function fingerprintDnsState(
  config: Omit<DnsBaselineSnapshot, 'capturedAt' | 'fingerprint'>,
): string {
  const canonical = JSON.stringify({
    adapterType: config.adapterType,
    networkSelector: config.networkSelector,
    filteringEnabled: config.filteringEnabled,
    safeSearchEnabled: config.safeSearchEnabled,
    blockedServices: [...config.blockedServices].sort(),
    userRules: [...config.userRules].sort(),
    upstreamDns: [...config.upstreamDns].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function createBaselineSnapshot(
  raw: Omit<DnsBaselineSnapshot, 'fingerprint'>,
): DnsBaselineSnapshot {
  assertNoSecretFields(raw);
  const { capturedAt, ...state } = raw;
  return {
    ...state,
    capturedAt,
    fingerprint: fingerprintDnsState(state),
  };
}

// Integration test for T11.33 — Test baseline snapshot against local Docker
// PostgreSQL (`docker compose ... up -d` and `pnpm db:migrate:deploy` required).
// All rows created are deleted in FK order in afterAll.
describe('T11.33: Policy baseline snapshot (database)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;
  const profileIds: string[] = [];
  const leaseIds: string[] = [];

  const now = new Date('2026-12-11T08:00:00.000Z');
  const expiresAt = new Date('2026-12-11T10:00:00.000Z');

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
    policyVersionId: string;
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
        name: `e2e-profile-${randomUUID()}`,
        description: 'Baseline snapshot test profile',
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
          blockedDomains: ['example-distraction.test'],
          allowedDomains: ['docs.local'],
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
      policyVersionId: version.id,
    };
  }

  it('captures and persists the initial DNS policy configuration JSONB before any restriction is applied', async () => {
    const { leaseId, scopeId, classroomId } = await createLeaseFixture();

    // Initially, originalConfiguration is null before baseline capture.
    const before = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    expect(before.originalConfiguration).toBeNull();
    expect(before.ownedChanges).toBeNull();

    // Capture initial DNS state observed on the isolated scope.
    const baseline = createBaselineSnapshot({
      adapterType: 'ADGUARD_HOME',
      networkSelector: '192.168.50.0/24',
      capturedAt: now.toISOString(),
      filteringEnabled: true,
      safeSearchEnabled: false,
      blockedServices: ['tiktok'],
      userRules: ['@@||school.local^', '||malware.test^'],
      upstreamDns: ['192.168.50.1'],
    });

    // Persist baseline only while originalConfiguration is still NULL (atomic).
    const { count } = await prisma.policyLease.updateMany({
      where: {
        id: leaseId,
        originalConfiguration: { equals: Prisma.DbNull },
      },
      data: {
        originalConfiguration: baseline as unknown as Prisma.InputJsonObject,
      },
    });
    expect(count).toBe(1);

    const opId = `op-baseline-${randomUUID()}`;
    await prisma.auditEvent.create({
      data: {
        actorKind: 'USER',
        actorUserId: teacherId,
        action: 'CAPTURE_BASELINE_SNAPSHOT',
        outcome: 'CONFIRMED',
        classroomSessionId: classroomId,
        scopeId,
        operationId: opId,
        occurredAt: now,
      },
    });

    // Verify exact JSONB round-trip from PostgreSQL and audit trail.
    const stored = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    expect(stored.originalConfiguration).toEqual(baseline);
    expect(
      (stored.originalConfiguration as unknown as DnsBaselineSnapshot)
        .fingerprint,
    ).toMatch(/^[0-9a-f]{64}$/);

    const audit = await prisma.auditEvent.findFirst({
      where: {
        classroomSessionId: classroomId,
        scopeId,
        operationId: opId,
        action: 'CAPTURE_BASELINE_SNAPSHOT',
      },
    });
    expect(audit?.outcome).toBe('CONFIRMED');
  });

  it('preserves the original baseline snapshot intact when restrictions are recorded in ownedChanges', async () => {
    const { leaseId } = await createLeaseFixture();

    const initialBaseline = createBaselineSnapshot({
      adapterType: 'ADGUARD_HOME',
      networkSelector: '192.168.50.0/24',
      capturedAt: now.toISOString(),
      filteringEnabled: true,
      safeSearchEnabled: false,
      blockedServices: [],
      userRules: ['@@||campus-portal.local^'],
      upstreamDns: ['192.168.50.1'],
    });

    await prisma.policyLease.update({
      where: { id: leaseId },
      data: {
        originalConfiguration:
          initialBaseline as unknown as Prisma.InputJsonObject,
      },
    });

    // A retry attempting to overwrite originalConfiguration with restricted DNS
    // state must be a no-op (count === 0) so the true baseline is never lost.
    const postRestrictionState = createBaselineSnapshot({
      adapterType: 'ADGUARD_HOME',
      networkSelector: '192.168.50.0/24',
      capturedAt: new Date(now.getTime() + 5_000).toISOString(),
      filteringEnabled: true,
      safeSearchEnabled: true,
      blockedServices: ['youtube'],
      userRules: ['@@||campus-portal.local^', '||example-distraction.test^'],
      upstreamDns: ['192.168.50.1'],
    });

    const overwriteAttempt = await prisma.policyLease.updateMany({
      where: {
        id: leaseId,
        originalConfiguration: { equals: Prisma.DbNull },
      },
      data: {
        originalConfiguration:
          postRestrictionState as unknown as Prisma.InputJsonObject,
      },
    });
    expect(overwriteAttempt.count).toBe(0);

    // Record ClassroomCast-owned restriction diff in ownedChanges separately.
    const ownedChanges = {
      addedUserRules: ['||example-distraction.test^'],
      addedBlockedServices: ['youtube'],
    };
    await prisma.policyLease.update({
      where: { id: leaseId },
      data: {
        ownedChanges: ownedChanges as unknown as Prisma.InputJsonObject,
        leaseState: 'VERIFIED',
      },
    });

    const stored = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    expect(stored.originalConfiguration).toEqual(initialBaseline);
    expect(stored.ownedChanges).toEqual(ownedChanges);
    expect(stored.leaseState).toBe('VERIFIED');
  });

  it('rejects snapshots containing credentials or secrets before writing to PolicyLease', async () => {
    const { leaseId } = await createLeaseFixture();

    const unsafeSnapshot = {
      adapterType: 'ADGUARD_HOME',
      networkSelector: '192.168.50.0/24',
      capturedAt: now.toISOString(),
      filteringEnabled: true,
      safeSearchEnabled: false,
      blockedServices: [],
      userRules: [],
      upstreamDns: ['192.168.50.1'],
      apiPassword: 'do-not-store-in-jsonb',
    };

    expect(() => assertNoSecretFields(unsafeSnapshot)).toThrow(/secret field/i);

    // Confirm nothing was persisted to originalConfiguration.
    const stored = await prisma.policyLease.findUniqueOrThrow({
      where: { id: leaseId },
    });
    expect(stored.originalConfiguration).toBeNull();
  });
});
