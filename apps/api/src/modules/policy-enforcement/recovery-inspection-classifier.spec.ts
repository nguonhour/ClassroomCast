import type {
  ObservedConfiguration,
  OwnedChanges,
} from '@classroomcast/shared';
import { classifyRecoveryConfiguration } from './recovery-inspection-classifier';

function snapshot(rules: string[], ids: string[] = []): ObservedConfiguration {
  return {
    schemaVersion: 1,
    adapterType: 'ADGUARD_HOME',
    adapterVersion: 'test',
    networkSelector: 'lan',
    observedAt: '2026-01-01T00:00:00Z',
    protectionEnabled: true,
    filteringEnabled: true,
    userRules: rules,
    blockedServices: { ids, schedule: {} },
  };
}

describe('recovery inspection classification', () => {
  it('preserves duplicate baseline counts, marks missing and retains unrelated additions', () => {
    const result = classifyRecoveryConfiguration(
      snapshot(['base', 'base', 'missing']),
      { schemaVersion: 1, changes: [] },
      snapshot(['base', 'base', 'base', 'admin']),
    );
    expect(result.unchangedBaseline).toEqual([
      expect.objectContaining({
        value: 'base',
        baselineCount: 2,
        observedCount: 3,
      }),
    ]);
    expect(result.missing).toEqual([
      expect.objectContaining({ value: 'missing' }),
    ]);
    expect(result.unrelated).toHaveLength(2);
  });
  it('marks matching entries ambiguous even with true, false or unknown applied state', () => {
    const planned: OwnedChanges = {
      schemaVersion: 1,
      changes: [
        { kind: 'USER_RULE', value: 'yes', applied: true },
        { kind: 'USER_RULE', value: 'no', applied: false },
        { kind: 'BLOCKED_SERVICE', value: 'service', applied: null },
        { kind: 'USER_RULE', value: 'missing', applied: true },
      ],
    };
    const result = classifyRecoveryConfiguration(
      snapshot([]),
      planned,
      snapshot(['yes', 'no', 'no'], ['service']),
    );
    expect(result.ambiguous).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: 'yes', snapshotApplied: true }),
        expect.objectContaining({
          value: 'no',
          snapshotApplied: false,
          observedCount: 2,
        }),
        expect.objectContaining({ value: 'service' }),
      ]),
    );
    expect(result.knownClassroomCast).toEqual([]);
    expect(result.missing).toEqual([
      expect.objectContaining({ value: 'missing' }),
    ]);
  });
  it('rejects conflicting baseline, planned duplicates and selector mismatch', () => {
    const baseline = snapshot(['base']);
    const planned: OwnedChanges = {
      schemaVersion: 1,
      changes: [{ kind: 'USER_RULE', value: 'base', applied: true }],
    };
    expect(() =>
      classifyRecoveryConfiguration(baseline, planned, snapshot(['base'])),
    ).toThrow();
    planned.changes = [
      { kind: 'USER_RULE', value: 'a', applied: false },
      { kind: 'USER_RULE', value: 'a', applied: true },
    ];
    expect(() =>
      classifyRecoveryConfiguration(baseline, planned, snapshot([])),
    ).toThrow();
    expect(() =>
      classifyRecoveryConfiguration(
        baseline,
        { schemaVersion: 1, changes: [] },
        { ...snapshot([]), networkSelector: 'other' },
      ),
    ).toThrow();
  });
});
