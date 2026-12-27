import { ConfigService } from '@nestjs/config';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type {
  ObservedConfiguration,
  OwnedChanges,
} from '@classroomcast/shared';
import { AdGuardPolicyAdapter } from '../../adapters/adguard/adguard-policy.adapter';
import {
  AdGuardClient,
  AdGuardUnavailableError,
} from '../../adapters/adguard/adguard.client';
import {
  DnsVerificationService,
  type DnsResolverExecutor,
} from '../../adapters/adguard/dns-verification.service';
import type { PrismaService } from '../../common/database/prisma.service';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyOperationService } from './policy-operation.service';
import { PolicyReconciliationService } from './policy-reconciliation.service';

interface FakeLeaseRow {
  id: string;
  classroomSessionId: string;
  scopeId: string;
  policyVersionId: string;
  originalConfiguration: ObservedConfiguration | null;
  ownedChanges: OwnedChanges | null;
  leaseState: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeOpRow {
  id: string;
  policyLeaseId: string;
  operationId: string;
  action: string;
  requestedState: string;
  acceptedState: string | null;
  observedState: string | null;
  verifiedState: string | null;
  resultState: string;
  retryCount: number;
  requestedAt: Date;
  completedAt: Date | null;
  verifiedAt: Date | null;
  externalOperationReference: string | null;
}

function createHarness() {
  const scope = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Portable Lab 3',
    adapterType: 'ADGUARD_HOME',
    networkSelector: '192.168.50.0/24',
    status: 'ACTIVE',
  };
  const profile = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Exam Mode',
    status: 'ACTIVE',
  };
  const version = {
    id: '33333333-3333-4333-8333-333333333333',
    profileId: profile.id,
    versionNumber: 1,
    content: {
      defaultMode: 'ALLOW_ALL',
      blockedDomains: ['distraction.test'],
      allowedDomains: ['docs.local'],
      blockedServices: ['youtube'],
    },
    profile,
  };
  const classroom = {
    id: '44444444-4444-4444-8444-444444444444',
    scopeId: scope.id,
    classroomState: 'OPEN',
    policyProfileId: profile.id,
    policyProfile: { ...profile, versions: [version] },
  };
  const grantedUserId = '55555555-5555-4555-8555-555555555555';

  const adguardState = {
    version: 'v1.0.2',
    protectionEnabled: true,
    filteringEnabled: true,
    userRules: ['@@||school.local^'],
    blockedServices: {
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' } as Record<string, unknown>,
    },
    failSetRulesRemaining: 0,
  };

  const leases: FakeLeaseRow[] = [];
  const ops: FakeOpRow[] = [];
  const audits: Array<{ action: string; outcome: string }> = [];
  let idSeq = 1;
  const nextId = () =>
    `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;

  const hydrateLease = (lease: FakeLeaseRow) => ({
    ...lease,
    scope,
    policyVersion: version,
    operations: ops
      .filter((o) => o.policyLeaseId === lease.id)
      .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime()),
  });

  const db = {
    $queryRaw: jest.fn(() => Promise.resolve([scope])),
    $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(db),
    ),
    enforcementScope: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === scope.id ? scope : null),
      ),
    },
    userScopeGrant: {
      findFirst: jest.fn(
        ({ where }: { where: { userId: string; scopeId: string } }) =>
          Promise.resolve(
            where.userId === grantedUserId && where.scopeId === scope.id
              ? { id: 'grant-1' }
              : null,
          ),
      ),
    },
    classroomSession: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === classroom.id ? classroom : null),
      ),
      findFirst: jest.fn(() => Promise.resolve(classroom)),
    },
    policyProfile: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === profile.id ? { ...profile, versions: [version] } : null,
        ),
      ),
    },
    policyLease: {
      findFirst: jest.fn(
        ({
          where,
          include,
        }: {
          where: {
            id?: string;
            scopeId?: string;
            leaseState?: { in: string[] };
          };
          include?: {
            operations?: { where?: { operationId?: string } };
          };
        }) => {
          const found = [...leases]
            .reverse()
            .find(
              (l) =>
                (!where.id || l.id === where.id) &&
                (!where.scopeId || l.scopeId === where.scopeId) &&
                (!where.leaseState ||
                  where.leaseState.in.includes(l.leaseState)),
            );
          if (!found) return Promise.resolve(null);
          const hydrated = {
            ...hydrateLease(found),
            classroomSession: classroom,
          };
          const opIdFilter = include?.operations?.where?.operationId;
          if (opIdFilter) {
            return Promise.resolve({
              ...hydrated,
              operations: hydrated.operations.filter(
                (o) => o.operationId === opIdFilter,
              ),
            });
          }
          return Promise.resolve(hydrated);
        },
      ),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) => {
        const found = leases.find((l) => l.id === where.id);
        if (!found) return Promise.reject(new Error('Lease not found'));
        return Promise.resolve(hydrateLease(found));
      }),
      create: jest.fn(({ data }: { data: Partial<FakeLeaseRow> }) => {
        const now = new Date();
        const row: FakeLeaseRow = {
          id: nextId(),
          classroomSessionId: data.classroomSessionId!,
          scopeId: data.scopeId!,
          policyVersionId: data.policyVersionId!,
          originalConfiguration:
            (data.originalConfiguration as ObservedConfiguration) ?? null,
          ownedChanges: (data.ownedChanges as OwnedChanges) ?? null,
          leaseState: data.leaseState!,
          expiresAt: data.expiresAt!,
          createdAt: now,
          updatedAt: now,
        };
        leases.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<FakeLeaseRow>;
        }) => {
          const found = leases.find((l) => l.id === where.id)!;
          Object.assign(found, data, { updatedAt: new Date() });
          return Promise.resolve(found);
        },
      ),
    },
    policyOperation: {
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { operationId?: string; policyLeaseId?: string };
        }) => {
          const found = [...ops]
            .reverse()
            .find(
              (o) =>
                (!where.operationId || o.operationId === where.operationId) &&
                (!where.policyLeaseId ||
                  o.policyLeaseId === where.policyLeaseId),
            );
          return Promise.resolve(found ?? null);
        },
      ),
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: {
            policyLeaseId_operationId: {
              policyLeaseId: string;
              operationId: string;
            };
          };
        }) => {
          const key = where.policyLeaseId_operationId;
          const found = ops.find(
            (o) =>
              o.policyLeaseId === key.policyLeaseId &&
              o.operationId === key.operationId,
          );
          return Promise.resolve(found ?? null);
        },
      ),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) => {
        const found = ops.find((o) => o.id === where.id)!;
        const lease = leases.find((l) => l.id === found.policyLeaseId)!;
        return Promise.resolve({
          ...found,
          policyLease: hydrateLease(lease),
        });
      }),
      create: jest.fn(({ data }: { data: Partial<FakeOpRow> }) => {
        const row: FakeOpRow = {
          id: nextId(),
          policyLeaseId: data.policyLeaseId!,
          operationId: data.operationId!,
          action: data.action!,
          requestedState: data.requestedState!,
          acceptedState: null,
          observedState: null,
          verifiedState: null,
          resultState: data.resultState!,
          retryCount: data.retryCount ?? 0,
          requestedAt: new Date(),
          completedAt: null,
          verifiedAt: null,
          externalOperationReference: null,
        };
        ops.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<FakeOpRow>;
        }) => {
          const found = ops.find((o) => o.id === where.id)!;
          Object.assign(found, data);
          return Promise.resolve(found);
        },
      ),
    },
    auditEvent: {
      create: jest.fn(
        ({ data }: { data: { action: string; outcome: string } }) => {
          audits.push({ action: data.action, outcome: data.outcome });
          return Promise.resolve(data);
        },
      ),
    },
  } as unknown as PrismaService;

  const adguardClient = {
    getStatus: () =>
      Promise.resolve({
        version: adguardState.version,
        protectionEnabled: adguardState.protectionEnabled,
        running: true,
      }),
    getFilteringStatus: () =>
      Promise.resolve({
        enabled: adguardState.filteringEnabled,
        userRules: [...adguardState.userRules],
      }),
    setFilteringRules: (rules: string[]) => {
      if (adguardState.failSetRulesRemaining > 0) {
        adguardState.failSetRulesRemaining -= 1;
        return Promise.reject(
          new AdGuardUnavailableError('Simulated write failure'),
        );
      }
      adguardState.userRules = [...rules];
      return Promise.resolve();
    },
    getBlockedServices: () =>
      Promise.resolve({
        ids: [...adguardState.blockedServices.ids],
        schedule: { ...adguardState.blockedServices.schedule },
      }),
    updateBlockedServices: (
      ids: string[],
      schedule: Record<string, unknown>,
    ) => {
      adguardState.blockedServices = {
        ids: [...ids],
        schedule: { ...schedule },
      };
      return Promise.resolve();
    },
  } as unknown as AdGuardClient;

  const dnsExecutor: DnsResolverExecutor = {
    resolveA: (domain: string) => {
      if (adguardState.userRules.includes(`@@||${domain}^`)) {
        return Promise.resolve({ answers: ['192.168.50.25'] });
      }
      if (adguardState.userRules.includes(`||${domain}^`)) {
        return Promise.resolve({ answers: ['0.0.0.0'] });
      }
      return Promise.resolve({ answers: ['93.184.216.34'] });
    },
  };

  const config = new ConfigService({
    ADGUARD_DNS_HOST: '127.0.0.1',
    ADGUARD_DNS_PORT: 53,
    ADGUARD_TIMEOUT_MS: 2000,
    POLICY_LEASE_DURATION_MINUTES: 120,
    POLICY_MAX_AUTO_RETRIES: 1,
  });

  const adapter = new AdGuardPolicyAdapter(adguardClient);
  const dnsVerifier = new DnsVerificationService(config, dnsExecutor);
  const leaseService = new PolicyLeaseService(db);
  const reconciliationService = new PolicyReconciliationService(
    db,
    config,
    adapter,
    dnsVerifier,
    leaseService,
  );
  const operationService = new PolicyOperationService(
    db,
    config,
    adapter,
    dnsVerifier,
    leaseService,
    reconciliationService,
  );

  return {
    scope,
    classroom,
    grantedUserId,
    adguardState,
    leases,
    ops,
    audits,
    operationService,
  };
}

describe('PolicyOperationService & PolicyReconciliationService (T16.80–T16.91)', () => {
  it('enforces scope grants, exposes DESIRED -> VERIFIED -> RESTORED, preserves campus IT rules, and rejects conflicting active leases', async () => {
    const h = createHarness();

    await expect(
      h.operationService.getScopeStatus(
        '99999999-9999-4999-8999-999999999999',
        h.scope.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    const before = await h.operationService.getScopeStatus(
      h.grantedUserId,
      h.scope.id,
    );
    expect(before.uiStatus).toBe('DESIRED');
    expect(before.statusFlags.desired).toBe(true);

    const applied = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      { classroomSessionId: h.classroom.id, operationId: 'op-apply-1' },
    );
    expect(applied.uiStatus).toBe('VERIFIED');
    expect(applied.verification.readBack?.passed).toBe(true);
    expect(applied.verification.blockedDomainCheck?.passed).toBe(true);
    expect(applied.verification.allowedExceptionCheck?.passed).toBe(true);
    expect(applied.operation.verifiedAt).not.toBeNull();

    // Competing apply with a different operationId fails exclusive lease check.
    await expect(
      h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
        classroomSessionId: h.classroom.id,
        operationId: 'op-apply-2',
      }),
    ).rejects.toThrow(ConflictException);

    // Campus IT adds an unrelated rule mid-class.
    h.adguardState.userRules.push('||campus-it-security.test^');

    const restored = await h.operationService.restorePolicy(
      h.grantedUserId,
      h.scope.id,
      { operationId: 'op-restore-1' },
    );
    expect(restored.uiStatus).toBe('RESTORED');
    expect(restored.verification.restoreBaselineMatched).toBe(true);
    expect(h.adguardState.userRules).toEqual([
      '@@||school.local^',
      '||campus-it-security.test^',
    ]);
    expect(h.adguardState.blockedServices).toEqual({
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    });
  });

  it('reconciles failed apply via safe retry or marks UNRESOLVED without losing originalConfiguration (T16.90)', async () => {
    const h = createHarness();
    h.adguardState.failSetRulesRemaining = 5;

    const failed = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      { classroomSessionId: h.classroom.id, operationId: 'op-fail-apply' },
    );
    expect(failed.uiStatus).toBe('UNRESOLVED');
    expect(failed.lease.leaseState).toBe('UNRESOLVED');
    expect(failed.desired.originalConfiguration?.userRules).toEqual([
      '@@||school.local^',
    ]);

    h.adguardState.failSetRulesRemaining = 0;
    const recovered = await h.operationService.reconcilePolicy(
      h.grantedUserId,
      h.scope.id,
      { leaseId: failed.lease.id, retry: true },
    );
    expect(recovered.uiStatus).toBe('VERIFIED');
    expect(recovered.desired.originalConfiguration?.userRules).toEqual([
      '@@||school.local^',
    ]);
  });

  it('keeps lease UNRESOLVED on failed restore and recovers safely on operator reconcile (T16.91)', async () => {
    const h = createHarness();
    const applied = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      { classroomSessionId: h.classroom.id, operationId: 'op-apply-r' },
    );
    expect(applied.uiStatus).toBe('VERIFIED');

    h.adguardState.failSetRulesRemaining = 5;
    const failedRestore = await h.operationService.restorePolicy(
      h.grantedUserId,
      h.scope.id,
      { leaseId: applied.lease.id, operationId: 'op-restore-fail' },
    );
    expect(failedRestore.uiStatus).toBe('UNRESOLVED');
    expect(failedRestore.lease.leaseState).toBe('UNRESOLVED');
    expect(failedRestore.operation.verifiedAt).toBeNull();

    h.adguardState.failSetRulesRemaining = 0;
    const reconciled = await h.operationService.reconcilePolicy(
      h.grantedUserId,
      h.scope.id,
      { leaseId: applied.lease.id, retry: true },
    );
    expect(reconciled.uiStatus).toBe('RESTORED');
    expect(reconciled.operation.verifiedAt).not.toBeNull();
    expect(h.adguardState.userRules).toEqual(['@@||school.local^']);
  });
});
