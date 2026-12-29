import type { ObservedConfiguration } from '@classroomcast/shared';
import { ExecutionPlanInvalidError } from './recovery-execution-plan';
import {
  createPreflightPlan,
  type PreflightDecision,
} from './recovery-preflight-plan';
import { ADGUARD_MVP_TARGET } from './policy-target';
import {
  compareRecoveryConfiguration,
  parseVerificationPlan,
  planBindsAttempt,
} from './recovery-verification';

function config(
  rules: string[],
  services: string[],
  schedule: Record<string, unknown> = { time_zone: 'UTC' },
): ObservedConfiguration {
  return {
    schemaVersion: 1,
    adapterType: 'ADGUARD_HOME',
    adapterVersion: '1',
    networkSelector: 'lan',
    observedAt: '2026-01-01T00:00:00Z',
    protectionEnabled: true,
    filteringEnabled: true,
    userRules: rules,
    blockedServices: { ids: services, schedule },
  };
}

function decision(
  value: string,
  verdict: 'KEEP' | 'REMOVE',
  kind: 'USER_RULE' | 'BLOCKED_SERVICE' = 'USER_RULE',
  observedCount = 1,
): PreflightDecision {
  return {
    findingId: `f-${value}`,
    auditEventId: `a-${value}`,
    kind,
    value,
    baselineCount: 0,
    observedCount,
    decision: verdict,
  };
}

function rawPlan(
  baseline: ObservedConfiguration,
  current: ObservedConfiguration,
  decisions: PreflightDecision[],
) {
  return JSON.parse(
    JSON.stringify({
      schemaVersion: 1,
      id: 'plan-1',
      attemptId: 'attempt-1',
      targetKey: ADGUARD_MVP_TARGET,
      scopeId: 'scope-1',
      policyLeaseId: 'lease-1',
      inspectionRevision: 1,
      ...createPreflightPlan(baseline, current, decisions),
    }),
  ) as Record<string, unknown>;
}

// Baseline: one rule twice (administrator duplicate) and one service.
const baseline = config(['@@||school^', '@@||school^'], ['tiktok']);
const inspected = config(
  ['@@||school^', '@@||school^', '||remove^', '||keep^', '||admin^'],
  ['tiktok', 'example-service'],
);
const decisions = [
  decision('||remove^', 'REMOVE'),
  decision('||keep^', 'KEEP'),
  decision('example-service', 'REMOVE', 'BLOCKED_SERVICE'),
];
const plan = () =>
  parseVerificationPlan(rawPlan(baseline, inspected, decisions));
const expectedLive = () =>
  config(['@@||school^', '@@||school^', '||keep^', '||admin^'], ['tiktok']);

describe('compareRecoveryConfiguration', () => {
  it('passes only when every category, and the whole configuration, match', () => {
    const result = compareRecoveryConfiguration(expectedLive(), plan());
    expect(result.passed).toBe(true);
    expect(result.differences).toEqual([]);
    expect(Object.values(result.categories).every((c) => c === 'MATCHED')).toBe(
      true,
    );
    expect(result.observedDigest).toBe(result.expectedDigest);
    expect(result).toMatchObject({ missingEntries: 0, unexpectedEntries: 0 });
  });

  it('ignores only the observation time', () => {
    const live = { ...expectedLive(), observedAt: '2030-05-05T00:00:00Z' };
    expect(compareRecoveryConfiguration(live, plan()).passed).toBe(true);
  });

  it('detects a removal that is still present', () => {
    const live = expectedLive();
    live.userRules.push('||remove^');
    const result = compareRecoveryConfiguration(live, plan());
    expect(result.passed).toBe(false);
    expect(result.categories.REMOVED_ENTRIES).toBe('DIFFERED');
    expect(result.categories.BASELINE_ENTRIES).toBe('MATCHED');
    expect(result.unexpectedEntries).toBe(1);
  });

  it('detects a missing KEEP, baseline or unrelated entry separately', () => {
    const noKeep = expectedLive();
    noKeep.userRules = noKeep.userRules.filter((r) => r !== '||keep^');
    expect(compareRecoveryConfiguration(noKeep, plan()).differences).toEqual(
      expect.arrayContaining(['KEPT_ENTRIES', 'USER_RULES']),
    );
    const noAdmin = expectedLive();
    noAdmin.userRules = noAdmin.userRules.filter((r) => r !== '||admin^');
    const unrelated = compareRecoveryConfiguration(noAdmin, plan());
    expect(unrelated.categories.UNRELATED_ENTRIES).toBe('DIFFERED');
    expect(unrelated.categories.KEPT_ENTRIES).toBe('MATCHED');
    expect(unrelated.missingEntries).toBe(1);
    const noService = expectedLive();
    noService.blockedServices.ids = [];
    expect(
      compareRecoveryConfiguration(noService, plan()).categories
        .BASELINE_ENTRIES,
    ).toBe('DIFFERED');
  });

  it('treats a lost or added duplicate copy as a difference', () => {
    const lostCopy = expectedLive();
    lostCopy.userRules.splice(0, 1);
    const lost = compareRecoveryConfiguration(lostCopy, plan());
    expect(lost.categories.BASELINE_ENTRIES).toBe('DIFFERED');
    expect(lost.missingEntries).toBe(1);
    const extraCopy = expectedLive();
    extraCopy.userRules.push('||admin^');
    const extra = compareRecoveryConfiguration(extraCopy, plan());
    expect(extra.categories.UNRELATED_ENTRIES).toBe('DIFFERED');
    expect(extra.categories.NO_UNEXPECTED_ENTRIES).toBe('DIFFERED');
  });

  it('detects an unexpected administrator entry', () => {
    const live = expectedLive();
    live.userRules.push('||new-admin-rule^');
    live.blockedServices.ids.push('youtube');
    const result = compareRecoveryConfiguration(live, plan());
    expect(result.categories.NO_UNEXPECTED_ENTRIES).toBe('DIFFERED');
    expect(result.categories.BLOCKED_SERVICES).toBe('DIFFERED');
    expect(result.unexpectedEntries).toBe(2);
  });

  it('compares values exactly, without trimming or case folding', () => {
    const live = expectedLive();
    live.userRules[2] = '||KEEP^';
    expect(compareRecoveryConfiguration(live, plan()).passed).toBe(false);
    const spaced = expectedLive();
    spaced.userRules[2] = '||keep^ ';
    expect(compareRecoveryConfiguration(spaced, plan()).passed).toBe(false);
  });

  it('treats a reordered list as a difference', () => {
    const live = expectedLive();
    live.userRules.reverse();
    const result = compareRecoveryConfiguration(live, plan());
    expect(result.categories.USER_RULES).toBe('DIFFERED');
    expect(result.categories.KEPT_ENTRIES).toBe('MATCHED');
    expect(result.passed).toBe(false);
  });

  it('detects a changed schedule, protection or adapter version', () => {
    const schedule = expectedLive();
    schedule.blockedServices.schedule = { time_zone: 'Asia/Phnom_Penh' };
    expect(compareRecoveryConfiguration(schedule, plan()).differences).toEqual([
      'BLOCKED_SERVICES_SCHEDULE',
      'COMPLETE_CONFIGURATION',
    ]);
    const disabled = { ...expectedLive(), filteringEnabled: false };
    expect(
      compareRecoveryConfiguration(disabled, plan()).categories.PROTECTION,
    ).toBe('DIFFERED');
    const upgraded = { ...expectedLive(), adapterVersion: '2' };
    expect(compareRecoveryConfiguration(upgraded, plan()).differences).toEqual([
      'ADAPTER',
      'COMPLETE_CONFIGURATION',
    ]);
  });
});

describe('parseVerificationPlan', () => {
  it('rejects an expected configuration that no longer matches its digest', () => {
    const raw = rawPlan(baseline, inspected, decisions);
    (raw.expectedConfiguration as { userRules: string[] }).userRules.push(
      '||smuggled^',
    );
    expect(() => parseVerificationPlan(raw)).toThrow(ExecutionPlanInvalidError);
  });

  it('rejects a plan that would expect an approved removal to remain', () => {
    const raw = rawPlan(baseline, inspected, decisions);
    const removals = raw.removals as { value: string }[];
    removals[0].value = '||keep^';
    expect(() => parseVerificationPlan(raw)).toThrow(ExecutionPlanInvalidError);
  });

  it('rejects a plan without binding fields', () => {
    const raw = rawPlan(baseline, inspected, decisions);
    delete raw.policyLeaseId;
    expect(() => parseVerificationPlan(raw)).toThrow(ExecutionPlanInvalidError);
  });

  it('binds the plan to one target, attempt, scope and lease', () => {
    const binding = {
      attemptId: 'attempt-1',
      scopeId: 'scope-1',
      policyLeaseId: 'lease-1',
    };
    expect(planBindsAttempt(plan(), binding)).toBe(true);
    expect(
      planBindsAttempt(plan(), { ...binding, policyLeaseId: 'lease-2' }),
    ).toBe(false);
    expect(planBindsAttempt(plan(), { ...binding, scopeId: 'scope-2' })).toBe(
      false,
    );
  });
});
