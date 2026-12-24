import { ConfigService } from '@nestjs/config';
import type {
  ObservedConfiguration,
  OwnedChanges,
} from '@classroomcast/shared';
import { AdGuardClient, AdGuardUnavailableError } from './adguard.client';
import { AdGuardHealthService } from './adguard-health.service';
import {
  AdGuardPolicyAdapter,
  AdGuardProtectionDisabledError,
} from './adguard-policy.adapter';

interface FakeAdGuardState {
  version: string;
  protectionEnabled: boolean;
  filteringEnabled: boolean;
  userRules: string[] | null;
  blockedServices: {
    ids: string[];
    schedule: Record<string, unknown>;
  };
}

function createFakeAdGuardClient(state: FakeAdGuardState) {
  const getStatus = jest.fn(() =>
    Promise.resolve({
      version: state.version,
      protectionEnabled: state.protectionEnabled,
      running: true,
    }),
  );
  const getFilteringStatus = jest.fn(() =>
    Promise.resolve({
      enabled: state.filteringEnabled,
      userRules: state.userRules ? [...state.userRules] : [],
    }),
  );
  const setFilteringRules = jest.fn((rules: string[]) => {
    state.userRules = [...rules];
    return Promise.resolve();
  });
  const getBlockedServices = jest.fn(() =>
    Promise.resolve({
      ids: [...state.blockedServices.ids],
      schedule: { ...state.blockedServices.schedule },
    }),
  );
  const updateBlockedServices = jest.fn(
    (ids: string[], schedule: Record<string, unknown>) => {
      state.blockedServices = {
        ids: [...ids],
        schedule: { ...schedule },
      };
      return Promise.resolve();
    },
  );
  const client = {
    getStatus,
    getFilteringStatus,
    setFilteringRules,
    getBlockedServices,
    updateBlockedServices,
  };
  return client as unknown as AdGuardClient & typeof client;
}

describe('AdGuardPolicyAdapter & AdGuardHealthService', () => {
  it('reads baseline configuration and normalizes null user_rules to [] (T16.78)', async () => {
    const state: FakeAdGuardState = {
      version: 'v1.0.2',
      protectionEnabled: true,
      filteringEnabled: true,
      userRules: null,
      blockedServices: {
        ids: ['tiktok'],
        schedule: { time_zone: 'Asia/Phnom_Penh' },
      },
    };
    const client = createFakeAdGuardClient(state);
    const adapter = new AdGuardPolicyAdapter(client);

    const baseline = await adapter.readBaseline('192.168.50.0/24');
    expect(baseline).toMatchObject({
      schemaVersion: 1,
      adapterType: 'ADGUARD_HOME',
      adapterVersion: 'v1.0.2',
      networkSelector: '192.168.50.0/24',
      protectionEnabled: true,
      filteringEnabled: true,
      userRules: [],
      blockedServices: {
        ids: ['tiktok'],
        schedule: { time_zone: 'Asia/Phnom_Penh' },
      },
    });
  });

  it('excludes pre-existing baseline rules from ownedChanges so ClassroomCast never removes IT rules', () => {
    const state: FakeAdGuardState = {
      version: 'v1.0.2',
      protectionEnabled: true,
      filteringEnabled: true,
      userRules: ['||existing-it-block.test^', '@@||school.local^'],
      blockedServices: { ids: ['tiktok'], schedule: {} },
    };
    const adapter = new AdGuardPolicyAdapter(createFakeAdGuardClient(state));
    const baseline: ObservedConfiguration = {
      schemaVersion: 1,
      adapterType: 'ADGUARD_HOME',
      adapterVersion: 'v1.0.2',
      networkSelector: '192.168.50.0/24',
      observedAt: '2026-12-24T00:00:00.000Z',
      protectionEnabled: true,
      filteringEnabled: true,
      userRules: ['||existing-it-block.test^', '@@||school.local^'],
      blockedServices: { ids: ['tiktok'], schedule: {} },
    };

    const { ownedChanges } = adapter.planOwnedChanges(
      {
        blockedDomains: ['existing-it-block.test', 'distraction.test'],
        allowedDomains: ['school.local', 'docs.local'],
        blockedServices: ['tiktok', 'youtube'],
      },
      baseline,
    );

    expect(ownedChanges).toEqual({
      schemaVersion: 1,
      changes: [
        { kind: 'USER_RULE', value: '||distraction.test^', applied: null },
        { kind: 'USER_RULE', value: '@@||docs.local^', applied: null },
        { kind: 'BLOCKED_SERVICE', value: 'youtube', applied: null },
      ],
    });
  });

  it('applies owned rules at the end, preserves schedule, reads back, and restores only owned entries from the end (T16.80, T16.81, T16.88, T16.89)', async () => {
    const state: FakeAdGuardState = {
      version: 'v1.0.2',
      protectionEnabled: true,
      filteringEnabled: true,
      userRules: ['# school rules', '@@||school.local^'],
      blockedServices: {
        ids: ['tiktok'],
        schedule: { time_zone: 'Asia/Phnom_Penh' },
      },
    };
    const client = createFakeAdGuardClient(state);
    const adapter = new AdGuardPolicyAdapter(client);

    const baseline = await adapter.readBaseline('192.168.50.0/24');
    const { ownedChanges } = adapter.planOwnedChanges(
      {
        blockedDomains: ['distraction.test'],
        allowedDomains: ['docs.local'],
        blockedServices: ['youtube'],
      },
      baseline,
    );

    await adapter.applyOwnedChanges(ownedChanges);
    expect(state.userRules).toEqual([
      '# school rules',
      '@@||school.local^',
      '||distraction.test^',
      '@@||docs.local^',
    ]);
    expect(state.blockedServices).toEqual({
      ids: ['tiktok', 'youtube'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    });

    const readBack = await adapter.readBackApply(
      ownedChanges,
      '192.168.50.0/24',
    );
    expect(readBack.verification.passed).toBe(true);
    expect(readBack.updatedOwnedChanges.changes.every((c) => c.applied)).toBe(
      true,
    );

    // Campus IT adds an unrelated security rule mid-class.
    state.userRules!.push('||malicious-phish.test^');

    await adapter.restoreOwnedChanges(readBack.updatedOwnedChanges);
    expect(state.userRules).toEqual([
      '# school rules',
      '@@||school.local^',
      '||malicious-phish.test^',
    ]);
    expect(state.blockedServices).toEqual({
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    });

    const restoreCheck = await adapter.readBackRestore(
      baseline,
      readBack.updatedOwnedChanges,
      '192.168.50.0/24',
    );
    expect(restoreCheck.verification.passed).toBe(true);
    expect(restoreCheck.verification.remainingOwnedChanges).toEqual([]);
    expect(restoreCheck.verification.externalAdditions).toEqual([
      '||malicious-phish.test^',
    ]);
    expect(
      restoreCheck.updatedOwnedChanges.changes.every(
        (c) => c.applied === false,
      ),
    ).toBe(true);
  });

  it('refuses to apply rules when AdGuard protection or filtering is disabled', async () => {
    const state: FakeAdGuardState = {
      version: 'v1.0.2',
      protectionEnabled: true,
      filteringEnabled: false,
      userRules: [],
      blockedServices: { ids: [], schedule: {} },
    };
    const client = createFakeAdGuardClient(state);
    const adapter = new AdGuardPolicyAdapter(client);
    const owned: OwnedChanges = {
      schemaVersion: 1,
      changes: [
        { kind: 'USER_RULE', value: '||distraction.test^', applied: null },
      ],
    };

    await expect(adapter.applyOwnedChanges(owned)).rejects.toThrow(
      AdGuardProtectionDisabledError,
    );
    expect(client.setFilteringRules.mock.calls).toHaveLength(0);
  });

  it('reports health as up, degraded, or down accurately (T16.75)', async () => {
    const state: FakeAdGuardState = {
      version: 'v1.0.2',
      protectionEnabled: true,
      filteringEnabled: true,
      userRules: [],
      blockedServices: { ids: [], schedule: {} },
    };
    const client = createFakeAdGuardClient(state);
    const health = new AdGuardHealthService(client);

    expect((await health.check()).status).toBe('up');

    state.filteringEnabled = false;
    const degraded = await health.check();
    expect(degraded.status).toBe('degraded');
    expect(degraded.reachable).toBe(true);

    client.getStatus.mockRejectedValueOnce(
      new AdGuardUnavailableError('connection refused'),
    );
    const down = await health.check();
    expect(down.status).toBe('down');
    expect(down.reachable).toBe(false);
  });

  it('fails honestly when ADGUARD_BASE_URL is not configured', async () => {
    const config = new ConfigService({});
    const client = new AdGuardClient(config);
    await expect(client.getStatus()).rejects.toThrow(AdGuardUnavailableError);
  });
});
