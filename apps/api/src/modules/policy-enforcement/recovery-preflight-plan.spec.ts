import type { ObservedConfiguration } from '@classroomcast/shared';
import {
  configurationsEqual,
  createPreflightPlan,
  validateOperationEvidence,
  type PreflightDecision,
} from './recovery-preflight-plan';

function snapshot(rules: string[]): ObservedConfiguration {
  return {
    schemaVersion: 1,
    adapterType: 'ADGUARD_HOME',
    adapterVersion: '1',
    networkSelector: 'lan',
    observedAt: '2026-01-01T00:00:00Z',
    protectionEnabled: true,
    filteringEnabled: true,
    userRules: rules,
    blockedServices: { ids: ['admin-service'], schedule: {} },
  };
}

describe('recovery preflight plan', () => {
  it('keeps the baseline and unrelated entries, preserving KEEP and removing only approved entries', () => {
    const decisions: PreflightDecision[] = [
      {
        findingId: '1',
        auditEventId: 'a',
        kind: 'USER_RULE',
        value: 'keep',
        baselineCount: 0,
        observedCount: 1,
        decision: 'KEEP',
      },
      {
        findingId: '2',
        auditEventId: 'b',
        kind: 'USER_RULE',
        value: 'remove',
        baselineCount: 0,
        observedCount: 1,
        decision: 'REMOVE',
      },
    ];
    const plan = createPreflightPlan(
      snapshot(['baseline']),
      snapshot(['baseline', 'admin', 'keep', 'remove']),
      decisions,
    );
    expect(plan.expectedConfiguration.userRules).toEqual([
      'baseline',
      'admin',
      'keep',
    ]);
    expect(plan.retained).toHaveLength(1);
    expect(plan.removals).toHaveLength(1);
    expect(plan.expectedConfiguration.blockedServices.ids).toEqual([
      'admin-service',
    ]);
  });
  it('rejects missing baseline and ambiguous duplicate removals', () => {
    expect(() =>
      createPreflightPlan(snapshot(['baseline']), snapshot([]), []),
    ).toThrow();
    expect(() =>
      createPreflightPlan(snapshot([]), snapshot(['x', 'x']), [
        {
          findingId: '1',
          auditEventId: 'a',
          kind: 'USER_RULE',
          value: 'x',
          baselineCount: 0,
          observedCount: 2,
          decision: 'REMOVE',
        },
      ]),
    ).toThrow();
  });
  it('compares configuration fields while ignoring only observation time', () => {
    expect(
      configurationsEqual(snapshot(['x']), {
        ...snapshot(['x']),
        observedAt: 'later',
      }),
    ).toBe(true);
    expect(configurationsEqual(snapshot(['x']), snapshot(['y']))).toBe(false);
  });
  it('lists baseline and unrelated entries as untouched, separately from decided entries', () => {
    const decision = (
      value: string,
      verdict: 'KEEP' | 'REMOVE',
    ): PreflightDecision => ({
      findingId: value,
      auditEventId: value,
      kind: 'USER_RULE',
      value,
      baselineCount: 0,
      observedCount: 1,
      decision: verdict,
    });
    const plan = createPreflightPlan(
      snapshot(['baseline', 'baseline']),
      snapshot(['baseline', 'baseline', 'baseline', 'admin', 'keep', 'remove']),
      [decision('keep', 'KEEP'), decision('remove', 'REMOVE')],
    );
    expect(plan.untouched.baseline).toEqual([
      { kind: 'USER_RULE', value: 'baseline', count: 2 },
      { kind: 'BLOCKED_SERVICE', value: 'admin-service', count: 1 },
    ]);
    // The extra live copy of a baseline rule and the admin rule are preserved.
    expect(plan.untouched.unrelated).toEqual([
      { kind: 'USER_RULE', value: 'baseline', count: 1 },
      { kind: 'USER_RULE', value: 'admin', count: 1 },
    ]);
    expect(plan.retained.map((e) => e.value)).toEqual(['keep']);
    expect(plan.removals.map((e) => e.value)).toEqual(['remove']);
    expect(plan.expectedDigest).not.toBe(plan.currentDigest);
  });
  it('produces identical current and expected digests when everything is kept', () => {
    const plan = createPreflightPlan(snapshot([]), snapshot(['keep']), [
      {
        findingId: '1',
        auditEventId: 'a',
        kind: 'USER_RULE',
        value: 'keep',
        baselineCount: 0,
        observedCount: 1,
        decision: 'KEEP',
      },
    ]);
    expect(plan.expectedDigest).toBe(plan.currentDigest);
    expect(plan.removals).toEqual([]);
  });
  it('rejects conflicting, stale or baseline-owned decisions and disabled protection', () => {
    const base: PreflightDecision = {
      findingId: '1',
      auditEventId: 'a',
      kind: 'USER_RULE',
      value: 'x',
      baselineCount: 0,
      observedCount: 1,
      decision: 'KEEP',
    };
    expect(() =>
      createPreflightPlan(snapshot([]), snapshot(['x']), [
        base,
        { ...base, findingId: '2', decision: 'REMOVE' },
      ]),
    ).toThrow('Conflicting decisions');
    expect(() =>
      createPreflightPlan(snapshot([]), snapshot(['x', 'x']), [base]),
    ).toThrow('no longer matches');
    expect(() =>
      createPreflightPlan(snapshot(['x']), snapshot(['x']), [
        { ...base, baselineCount: 1 },
      ]),
    ).toThrow('no longer matches');
    expect(() =>
      createPreflightPlan(
        snapshot([]),
        {
          ...snapshot(['x']),
          filteringEnabled: false,
        },
        [base],
      ),
    ).toThrow('Protection disabled');
  });
  it('accepts one apply with pending restores and rejects conflicting operation evidence', () => {
    const apply = { action: 'APPLY', resultState: 'UNRESOLVED' };
    expect(() =>
      validateOperationEvidence([
        apply,
        { action: 'RESTORE', resultState: 'UNRESOLVED' },
      ]),
    ).not.toThrow();
    expect(() => validateOperationEvidence([])).toThrow('missing');
    expect(() => validateOperationEvidence([apply, apply])).toThrow(
      'Multiple apply',
    );
    expect(() =>
      validateOperationEvidence([
        apply,
        { action: 'RESTORE', resultState: 'COMPLETED' },
      ]),
    ).toThrow('Restore reported completion');
    expect(() =>
      validateOperationEvidence([
        apply,
        { action: 'SOMETHING_ELSE', resultState: 'PENDING' },
      ]),
    ).toThrow('Unknown operation');
  });
});
