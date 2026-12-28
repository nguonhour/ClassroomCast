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
import type { PolicyTargetOwnershipService } from './policy-target-ownership.service';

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
  requestFingerprint: string | null;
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
      // The only classroom: lease acquisition's search for another open or
      // ending classroom (`id: { not }`) finds none.
      findFirst: jest.fn(({ where }: { where?: { id?: { not?: string } } }) =>
        Promise.resolve(where?.id?.not === classroom.id ? null : classroom),
      ),
    },
    policyVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === version.id ? version : null),
      ),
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
    // Status projection reads the shared target's ownership; free here.
    policyTargetOwnership: {
      findUnique: jest.fn().mockResolvedValue(null),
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
          requestFingerprint: data.requestFingerprint ?? null,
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
    getDnsInfo: () =>
      Promise.resolve({
        blockingMode: 'default',
        blockingIpv4: '',
        blockingIpv6: '',
        protectionEnabled: adguardState.protectionEnabled,
      }),
    getRewrites: () => Promise.resolve([]),
    // Mirrors AdGuard's query log for the blocked answers the executor gives.
    queryLog: ({ search = '' }: { search?: string } = {}) => {
      const rule = `||${search}^`;
      const filtered =
        adguardState.userRules.includes(rule) &&
        !adguardState.userRules.includes(`@@${rule}`);
      return Promise.resolve({
        entries: filtered
          ? [
              {
                time: new Date().toISOString(),
                questionName: search,
                questionType: 'A',
                reason: 'FilteredBlackList',
                status: 'NOERROR',
                ruleTexts: [rule],
                customRuleTexts: [rule],
                clientMatched: null,
              },
            ]
          : [],
        oldest: null,
      });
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
  const dnsVerifier = new DnsVerificationService(
    config,
    adguardClient,
    dnsExecutor,
  );
  let owned = false;
  const ownership = {
    run: async <T>(action: () => Promise<T>): Promise<T> => {
      if (owned) throw new ConflictException({ code: 'ADGUARD_TARGET_BUSY' });
      owned = true;
      try {
        return await action();
      } finally {
        owned = false;
      }
    },
    beforeMutation: () => Promise.resolve(),
    assertCurrentOwner: () => Promise.resolve(),
    updateOperation: (args: Parameters<typeof db.policyOperation.update>[0]) =>
      db.policyOperation.update(args),
  } as unknown as PolicyTargetOwnershipService;
  const leaseService = new PolicyLeaseService(db, ownership);
  const reconciliationService = new PolicyReconciliationService(
    db,
    config,
    adapter,
    dnsVerifier,
    leaseService,
    ownership,
  );
  const operationService = new PolicyOperationService(
    db,
    config,
    adapter,
    dnsVerifier,
    leaseService,
    reconciliationService,
    ownership,
  );

  return {
    scope,
    classroom,
    grantedUserId,
    adguardState,
    adguardClient,
    isOwned: () => owned,
    leases,
    ops,
    audits,
    operationService,
  };
}

describe('PolicyOperationService & PolicyReconciliationService (T16.80–T16.91)', () => {
  it('holds target ownership while reading baseline, writing and reading back', async () => {
    const h = createHarness();
    const read = h.adguardClient.getFilteringStatus.bind(h.adguardClient);
    const write = h.adguardClient.setFilteringRules.bind(h.adguardClient);
    let reads = 0;
    jest
      .spyOn(h.adguardClient, 'getFilteringStatus')
      .mockImplementation(async () => {
        expect(h.isOwned()).toBe(true);
        reads += 1;
        return read();
      });
    jest
      .spyOn(h.adguardClient, 'setFilteringRules')
      .mockImplementation(async (rules) => {
        expect(h.isOwned()).toBe(true);
        return write(rules);
      });
    await h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
      classroomSessionId: h.classroom.id,
    });
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(h.isOwned()).toBe(false);
  });

  it('rejects restore while apply read-back verification is in flight', async () => {
    const h = createHarness();
    let releaseRead!: () => void;
    let signalRead!: () => void;
    const started = new Promise<void>((resolve) => {
      signalRead = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const read = h.adguardClient.getFilteringStatus.bind(h.adguardClient);
    let reads = 0;
    jest
      .spyOn(h.adguardClient, 'getFilteringStatus')
      .mockImplementation(async () => {
        reads += 1;
        if (reads === 3) {
          signalRead();
          await released;
        }
        return read();
      });
    const apply = h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
      classroomSessionId: h.classroom.id,
    });
    await started;
    try {
      await expect(
        h.operationService.restorePolicy(h.grantedUserId, h.scope.id),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
    } finally {
      releaseRead();
      await apply;
    }
  });

  it('returns an identical completed apply and rejects a changed request', async () => {
    const h = createHarness();
    const input = {
      classroomSessionId: h.classroom.id,
      operationId: 'retry-apply',
    };
    const first = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      input,
    );
    const write = jest.spyOn(h.adguardClient, 'setFilteringRules');
    const retry = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      input,
    );
    expect(retry.operation.id).toBe(first.operation.id);
    expect(write).not.toHaveBeenCalled();
    await expect(
      h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
        ...input,
        blockedVerifyDomain: 'different.test',
      }),
    ).rejects.toMatchObject({ response: { code: 'OPERATION_ID_REUSED' } });
    h.ops[0].requestFingerprint = null;
    await expect(
      h.operationService.applyPolicy(h.grantedUserId, h.scope.id, input),
    ).rejects.toMatchObject({ response: { code: 'OPERATION_ID_REUSED' } });
  });

  it('returns an identical completed restore and rejects changed parameters', async () => {
    const h = createHarness();
    const applied = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      {
        classroomSessionId: h.classroom.id,
        operationId: 'before-retry-restore',
      },
    );
    const input = { leaseId: applied.lease.id, operationId: 'retry-restore' };
    const first = await h.operationService.restorePolicy(
      h.grantedUserId,
      h.scope.id,
      input,
    );
    const write = jest.spyOn(h.adguardClient, 'setFilteringRules');
    const retry = await h.operationService.restorePolicy(
      h.grantedUserId,
      h.scope.id,
      input,
    );
    expect(retry.operation.id).toBe(first.operation.id);
    expect(write).not.toHaveBeenCalled();
    await expect(
      h.operationService.restorePolicy(h.grantedUserId, h.scope.id, {
        ...input,
        blockedVerifyDomain: 'different.test',
      }),
    ).rejects.toMatchObject({ response: { code: 'OPERATION_ID_REUSED' } });
  });

  it('rejects a second scope while the shared AdGuard target has an active lease', async () => {
    const h = createHarness();
    await h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
      classroomSessionId: h.classroom.id,
      operationId: 'first-scope-apply',
    });

    h.scope.id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    h.classroom.scopeId = h.scope.id;
    await expect(
      h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
        classroomSessionId: h.classroom.id,
        operationId: 'second-scope-apply',
      }),
    ).rejects.toMatchObject({ response: { code: 'SCOPE_LEASE_CONFLICT' } });
    expect(h.leases).toHaveLength(1);
  });

  it('does not report restoration while an earlier apply write is still in flight', async () => {
    const h = createHarness();
    let releaseWrite!: () => void;
    let signalWrite!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      signalWrite = resolve;
    });
    const writeReleased = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const write = h.adguardClient.setFilteringRules.bind(h.adguardClient);
    jest
      .spyOn(h.adguardClient, 'setFilteringRules')
      .mockImplementationOnce(async (rules) => {
        signalWrite();
        await writeReleased;
        await write(rules);
      });

    const apply = h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
      classroomSessionId: h.classroom.id,
      operationId: 'delayed-apply',
    });
    await writeStarted;
    try {
      await expect(
        h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
          classroomSessionId: h.classroom.id,
          operationId: 'delayed-apply',
        }),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      await expect(
        h.operationService.reconcilePolicy(h.grantedUserId, h.scope.id),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      const result = await Promise.allSettled([
        h.operationService.restorePolicy(h.grantedUserId, h.scope.id, {
          operationId: 'concurrent-restore',
        }),
      ]);
      expect(result[0].status).toBe('rejected');
    } finally {
      releaseWrite();
      await apply;
    }
  });

  it('rejects apply, duplicate restore and reconciliation while restore is writing', async () => {
    const h = createHarness();
    await h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
      classroomSessionId: h.classroom.id,
      operationId: 'before-restore',
    });
    let releaseWrite!: () => void;
    let signalWrite!: () => void;
    const started = new Promise<void>((resolve) => {
      signalWrite = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const write = h.adguardClient.setFilteringRules.bind(h.adguardClient);
    jest
      .spyOn(h.adguardClient, 'setFilteringRules')
      .mockImplementationOnce(async (rules) => {
        signalWrite();
        await released;
        return write(rules);
      });
    const restore = h.operationService.restorePolicy(
      h.grantedUserId,
      h.scope.id,
      {
        operationId: 'delayed-restore',
      },
    );
    await started;
    try {
      await expect(
        h.operationService.restorePolicy(h.grantedUserId, h.scope.id, {
          operationId: 'delayed-restore',
        }),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      await expect(
        h.operationService.applyPolicy(h.grantedUserId, h.scope.id, {
          classroomSessionId: h.classroom.id,
        }),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
      await expect(
        h.operationService.reconcilePolicy(h.grantedUserId, h.scope.id),
      ).rejects.toMatchObject({ response: { code: 'ADGUARD_TARGET_BUSY' } });
    } finally {
      releaseWrite();
      await restore;
    }
  });

  it('does not automatically retry an ambiguous AdGuard write', async () => {
    const h = createHarness();
    h.adguardState.failSetRulesRemaining = 5;
    const write = jest.spyOn(h.adguardClient, 'setFilteringRules');

    const result = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      { classroomSessionId: h.classroom.id, operationId: 'ambiguous-apply' },
    );

    expect(result.lease.leaseState).toBe('UNRESOLVED');
    expect(write).toHaveBeenCalledTimes(1);
    await expect(
      h.operationService.restorePolicy(h.grantedUserId, h.scope.id, {
        leaseId: result.lease.id,
      }),
    ).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_UNRESOLVED' },
    });
    await expect(
      h.operationService.reconcilePolicy(h.grantedUserId, h.scope.id, {
        leaseId: result.lease.id,
      }),
    ).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_UNRESOLVED' },
    });
  });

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

  it('keeps an ambiguous apply unresolved and preserves its original configuration', async () => {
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
    await expect(
      h.operationService.reconcilePolicy(h.grantedUserId, h.scope.id, {
        leaseId: failed.lease.id,
        retry: true,
      }),
    ).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_UNRESOLVED' },
    });
    expect(h.leases[0].leaseState).toBe('UNRESOLVED');
    expect(h.leases[0].originalConfiguration?.userRules).toEqual([
      '@@||school.local^',
    ]);
    expect(h.adguardState.userRules).toEqual(['@@||school.local^']);
  });

  it('keeps an ambiguous restore unresolved and rejects ordinary reconciliation', async () => {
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
    await expect(
      h.operationService.reconcilePolicy(h.grantedUserId, h.scope.id, {
        leaseId: applied.lease.id,
        retry: true,
      }),
    ).rejects.toMatchObject({
      response: { code: 'ADGUARD_TARGET_UNRESOLVED' },
    });
    expect(h.leases[0].leaseState).toBe('UNRESOLVED');
    expect(h.adguardState.userRules).toContain('||distraction.test^');
  });

  it('reconciles a degraded, non-ambiguous apply without overwriting its baseline', async () => {
    const h = createHarness();
    const applied = await h.operationService.applyPolicy(
      h.grantedUserId,
      h.scope.id,
      { classroomSessionId: h.classroom.id, operationId: 'degraded-apply' },
    );
    h.adguardState.userRules = h.adguardState.userRules.filter(
      (rule) => rule !== '||distraction.test^',
    );
    h.leases[0].leaseState = 'DEGRADED';

    const recovered = await h.operationService.reconcilePolicy(
      h.grantedUserId,
      h.scope.id,
      { leaseId: applied.lease.id, retry: true },
    );
    expect(recovered.uiStatus).toBe('VERIFIED');
    expect(recovered.desired.originalConfiguration?.userRules).toEqual([
      '@@||school.local^',
    ]);
    expect(h.adguardState.userRules).toContain('||distraction.test^');
  });
});
