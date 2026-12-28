import type { ObservedConfiguration } from '@classroomcast/shared';
import {
  ExecutionPlanInvalidError,
  ExecutionStartingStateChangedError,
  parseStoredPlan,
  planRecoveryWrites,
  UnsafeRemovalError,
  type StoredExecutionPlan,
} from './recovery-execution-plan';
import {
  createPreflightPlan,
  type PreflightDecision,
} from './recovery-preflight-plan';

function config(rules: string[], services: string[]): ObservedConfiguration {
  return {
    schemaVersion: 1,
    adapterType: 'ADGUARD_HOME',
    adapterVersion: '1',
    networkSelector: 'lan',
    observedAt: '2026-01-01T00:00:00Z',
    protectionEnabled: true,
    filteringEnabled: true,
    userRules: rules,
    blockedServices: { ids: services, schedule: { time_zone: 'UTC' } },
  };
}

function decision(
  value: string,
  verdict: 'KEEP' | 'REMOVE',
  kind: 'USER_RULE' | 'BLOCKED_SERVICE' = 'USER_RULE',
): PreflightDecision {
  return {
    findingId: `f-${value}`,
    auditEventId: `a-${value}`,
    kind,
    value,
    baselineCount: 0,
    observedCount: 1,
    decision: verdict,
  };
}

/** A stored plan exactly as preflight persists it (JSON round trip). */
function stored(
  baseline: ObservedConfiguration,
  current: ObservedConfiguration,
  decisions: PreflightDecision[],
): StoredExecutionPlan {
  const plan = createPreflightPlan(baseline, current, decisions);
  return parseStoredPlan(
    JSON.parse(
      JSON.stringify({
        schemaVersion: 1,
        id: 'plan-1',
        attemptId: 'attempt-1',
        scopeId: 'scope-1',
        inspectionRevision: 1,
        ...plan,
      }),
    ),
  );
}

describe('recovery execution writes', () => {
  const baseline = config(['baseline'], ['base-service']);
  const current = config(
    ['baseline', 'admin', 'keep', 'remove'],
    ['base-service', 'admin-service', 'remove-service'],
  );
  const plan = stored(baseline, current, [
    decision('keep', 'KEEP'),
    decision('remove', 'REMOVE'),
    decision('remove-service', 'REMOVE', 'BLOCKED_SERVICE'),
  ]);

  it('removes only approved entries and preserves baseline, KEEP, admin entries and the schedule', () => {
    const writes = planRecoveryWrites(current, plan);
    expect(writes.userRules).toEqual(['baseline', 'admin', 'keep']);
    expect(writes.blockedServices).toEqual({
      ids: ['base-service', 'admin-service'],
      schedule: { time_zone: 'UTC' },
    });
    expect(writes).toMatchObject({ ruleRemovals: 1, serviceRemovals: 1 });
  });

  it('writes nothing for a plan with only KEEP decisions', () => {
    const keepOnly = stored(
      baseline,
      config(['baseline', 'keep'], ['base-service']),
      [decision('keep', 'KEEP')],
    );
    expect(
      planRecoveryWrites(
        config(['baseline', 'keep'], ['base-service']),
        keepOnly,
      ),
    ).toEqual({
      userRules: null,
      blockedServices: null,
      ruleRemovals: 0,
      serviceRemovals: 0,
    });
  });

  it('refuses to write when the live state is not the plan starting state', () => {
    expect(() =>
      planRecoveryWrites(
        { ...current, userRules: [...current.userRules, 'late-admin'] },
        plan,
      ),
    ).toThrow(ExecutionStartingStateChangedError);
    expect(() =>
      planRecoveryWrites({ ...current, filteringEnabled: false }, plan),
    ).toThrow(ExecutionStartingStateChangedError);
    expect(() =>
      planRecoveryWrites(
        {
          ...current,
          blockedServices: { ...current.blockedServices, schedule: {} },
        },
        plan,
      ),
    ).toThrow(ExecutionStartingStateChangedError);
  });

  it('ignores observation time but nothing else', () => {
    expect(() =>
      planRecoveryWrites(
        { ...current, observedAt: '2027-01-01T00:00:00Z' },
        plan,
      ),
    ).not.toThrow();
  });

  it('never guesses at duplicates, protected entries or tampered removals', () => {
    const tampered = (change: Partial<StoredExecutionPlan>) => () =>
      planRecoveryWrites(current, { ...plan, ...change });
    expect(
      tampered({ removals: [...plan.removals, plan.removals[0]] }),
    ).toThrow(UnsafeRemovalError);
    expect(
      tampered({
        removals: [{ ...plan.removals[0], value: 'keep' }],
      }),
    ).toThrow(UnsafeRemovalError);
    expect(
      tampered({
        removals: [{ ...plan.removals[0], value: 'baseline' }],
      }),
    ).toThrow(UnsafeRemovalError);
    expect(
      tampered({ removals: [{ ...plan.removals[0], observedCount: 2 }] }),
    ).toThrow(UnsafeRemovalError);
    // Removing an unlisted admin entry cannot reach the expected digest.
    expect(
      tampered({ removals: [{ ...plan.removals[0], value: 'admin' }] }),
    ).toThrow(UnsafeRemovalError);
  });

  it('rejects malformed stored plans', () => {
    expect(() => parseStoredPlan(null)).toThrow(ExecutionPlanInvalidError);
    expect(() => parseStoredPlan({ schemaVersion: 2 })).toThrow(
      ExecutionPlanInvalidError,
    );
    const raw = { schemaVersion: 1, ...plan, untouched: { baseline: [] } };
    expect(() => parseStoredPlan(raw)).not.toThrow();
    expect(() =>
      parseStoredPlan({
        ...raw,
        removals: [{ ...raw.removals[0], decision: 'KEEP' }],
      }),
    ).toThrow(ExecutionPlanInvalidError);
    expect(() => parseStoredPlan({ ...raw, currentDigest: 'abc' })).toThrow(
      ExecutionPlanInvalidError,
    );
  });
});
