import {
  assertOwnedChangesIdentityUnchanged,
  InvalidSnapshotError,
  UnsupportedSnapshotVersionError,
  validateObservedConfiguration,
  validateOwnedChanges,
} from './policy-snapshot.validator';

describe('policy-snapshot.validator', () => {
  const validBaseline = {
    schemaVersion: 1 as const,
    adapterType: 'ADGUARD_HOME' as const,
    adapterVersion: 'v1.0.2',
    networkSelector: '192.168.50.0/24',
    observedAt: '2026-12-24T01:00:00.000Z',
    protectionEnabled: true,
    filteringEnabled: true,
    userRules: ['@@||school.local^'],
    blockedServices: {
      ids: ['tiktok'],
      schedule: { time_zone: 'Asia/Phnom_Penh' },
    },
  };

  it('accepts valid schemaVersion 1 ObservedConfiguration and OwnedChanges', () => {
    expect(validateObservedConfiguration(validBaseline)).toEqual(validBaseline);
    const validOwned = {
      schemaVersion: 1 as const,
      changes: [
        {
          kind: 'USER_RULE' as const,
          value: '||distraction.test^',
          applied: null,
        },
      ],
    };
    expect(validateOwnedChanges(validOwned)).toEqual(validOwned);
  });

  it('rejects secret keys and unknown fields such as upstreamDns', () => {
    expect(() =>
      validateObservedConfiguration({
        ...validBaseline,
        apiPassword: 'secret',
      }),
    ).toThrow(InvalidSnapshotError);

    expect(() =>
      validateObservedConfiguration({
        ...validBaseline,
        upstreamDns: ['https://dns.example/private-id'],
      }),
    ).toThrow(InvalidSnapshotError);
  });

  it('refuses unknown schemaVersion without guessing', () => {
    expect(() =>
      validateObservedConfiguration({ ...validBaseline, schemaVersion: 2 }),
    ).toThrow(UnsupportedSnapshotVersionError);

    expect(() =>
      validateOwnedChanges({ schemaVersion: 99, changes: [] }),
    ).toThrow(UnsupportedSnapshotVersionError);
  });

  it('rejects mutating kind or value in ownedChanges while permitting applied updates', () => {
    const initial = validateOwnedChanges({
      schemaVersion: 1,
      changes: [
        { kind: 'USER_RULE', value: '||distraction.test^', applied: null },
      ],
    });
    const updatedApplied = validateOwnedChanges({
      schemaVersion: 1,
      changes: [
        { kind: 'USER_RULE', value: '||distraction.test^', applied: true },
      ],
    });
    expect(() =>
      assertOwnedChangesIdentityUnchanged(initial, updatedApplied),
    ).not.toThrow();

    const mutatedValue = validateOwnedChanges({
      schemaVersion: 1,
      changes: [{ kind: 'USER_RULE', value: '||other.test^', applied: true }],
    });
    expect(() =>
      assertOwnedChangesIdentityUnchanged(initial, mutatedValue),
    ).toThrow(InvalidSnapshotError);
  });
});
