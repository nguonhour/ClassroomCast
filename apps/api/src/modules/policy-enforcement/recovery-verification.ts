import { isDeepStrictEqual } from 'node:util';
import type { ObservedConfiguration } from '@classroomcast/shared';
import { validateObservedConfiguration } from './policy-snapshot.validator';
import { ADGUARD_MVP_TARGET } from './policy-target';
import {
  ExecutionPlanInvalidError,
  parseStoredPlan,
  type StoredEntry,
  type StoredExecutionPlan,
} from './recovery-execution-plan';
import {
  comparableConfiguration,
  configurationDigest,
} from './recovery-preflight-plan';

export type ComparableConfiguration = Omit<ObservedConfiguration, 'observedAt'>;

export interface VerificationPlan extends StoredExecutionPlan {
  targetKey: string;
  policyLeaseId: string;
  unrelated: StoredEntry[];
  expectedConfiguration: ComparableConfiguration;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const countOf = (items: readonly string[], value: string) =>
  items.filter((item) => item === value).length;

const listOf = (config: ComparableConfiguration, kind: StoredEntry['kind']) =>
  kind === 'USER_RULE' ? config.userRules : config.blockedServices.ids;

/**
 * Parse the fields verification relies on. The stored plan is untrusted JSON,
 * so its expected configuration must still be a valid configuration whose
 * digest is the plan's own expected digest, and every approved removal must be
 * absent from it. Anything inconsistent makes the plan unusable.
 */
export function parseVerificationPlan(raw: unknown): VerificationPlan {
  const plan = parseStoredPlan(raw);
  const record = raw as Record<string, unknown>;
  const untouched = record.untouched as Record<string, unknown>;
  if (
    typeof record.targetKey !== 'string' ||
    typeof record.policyLeaseId !== 'string' ||
    !Array.isArray(untouched.unrelated) ||
    !isRecord(record.expectedConfiguration)
  )
    throw new ExecutionPlanInvalidError('verification fields');
  let expected: ComparableConfiguration;
  try {
    expected = comparableConfiguration(
      validateObservedConfiguration({
        ...record.expectedConfiguration,
        // The validator requires a timestamp; it is not part of the comparison.
        observedAt: new Date(0).toISOString(),
      }),
    );
  } catch {
    throw new ExecutionPlanInvalidError('expected configuration');
  }
  if (configurationDigest(expected) !== plan.expectedDigest)
    throw new ExecutionPlanInvalidError('expected digest');
  if (plan.removals.some((r) => countOf(listOf(expected, r.kind), r.value)))
    throw new ExecutionPlanInvalidError('removal still expected');
  const unrelated = parseStoredPlan({
    ...record,
    untouched: { ...untouched, baseline: untouched.unrelated },
  }).baseline;
  return {
    ...plan,
    targetKey: record.targetKey,
    policyLeaseId: record.policyLeaseId,
    unrelated,
    expectedConfiguration: expected,
  };
}

export const VERIFICATION_CATEGORIES = [
  'PROTECTION',
  'ADAPTER',
  'BASELINE_ENTRIES',
  'KEPT_ENTRIES',
  'REMOVED_ENTRIES',
  'UNRELATED_ENTRIES',
  'NO_UNEXPECTED_ENTRIES',
  'USER_RULES',
  'BLOCKED_SERVICES',
  'BLOCKED_SERVICES_SCHEDULE',
  'COMPLETE_CONFIGURATION',
] as const;

export type VerificationCategory = (typeof VERIFICATION_CATEGORIES)[number];
export type CategoryResult = 'MATCHED' | 'DIFFERED';

export interface VerificationComparison {
  passed: boolean;
  categories: Record<VerificationCategory, CategoryResult>;
  differences: VerificationCategory[];
  observedDigest: string;
  expectedDigest: string;
  /** Entry copies the plan expects that are not live, and live copies it does not expect. */
  missingEntries: number;
  unexpectedEntries: number;
  userRuleCount: number;
  blockedServiceCount: number;
}

function surplus(
  from: readonly string[],
  against: readonly string[],
): { values: string[]; copies: number } {
  const values: string[] = [];
  let copies = 0;
  for (const value of new Set(from)) {
    const extra = countOf(from, value) - countOf(against, value);
    if (extra > 0) {
      values.push(value);
      copies += extra;
    }
  }
  return { values, copies };
}

/**
 * Compare the live configuration with the plan's complete expected
 * configuration. Values are compared exactly as AdGuard returned them: no
 * trimming, case folding, deduplication or reordering. Every category reports
 * separately, and verification passes only when all of them match, including
 * the digest of the whole configuration.
 *
 * Entry categories compare the number of live copies of each value with the
 * number the expected configuration holds, so an added or lost duplicate is a
 * difference, not a match. List categories compare order as well.
 */
export function compareRecoveryConfiguration(
  live: ObservedConfiguration,
  plan: VerificationPlan,
): VerificationComparison {
  const actual = comparableConfiguration(live);
  const expected = plan.expectedConfiguration;
  const sameCount = (entry: StoredEntry) =>
    countOf(listOf(actual, entry.kind), entry.value) ===
    countOf(listOf(expected, entry.kind), entry.value);
  const entriesMatch = (list: readonly StoredEntry[]): CategoryResult =>
    list.every(sameCount) ? 'MATCHED' : 'DIFFERED';
  const result = (ok: boolean): CategoryResult => (ok ? 'MATCHED' : 'DIFFERED');

  const unexpectedRules = surplus(actual.userRules, expected.userRules);
  const unexpectedServices = surplus(
    actual.blockedServices.ids,
    expected.blockedServices.ids,
  );
  const missingRules = surplus(expected.userRules, actual.userRules);
  const missingServices = surplus(
    expected.blockedServices.ids,
    actual.blockedServices.ids,
  );
  const observedDigest = configurationDigest(actual);

  const categories: Record<VerificationCategory, CategoryResult> = {
    PROTECTION: result(
      actual.protectionEnabled &&
        actual.filteringEnabled &&
        actual.protectionEnabled === expected.protectionEnabled &&
        actual.filteringEnabled === expected.filteringEnabled,
    ),
    ADAPTER: result(
      actual.schemaVersion === expected.schemaVersion &&
        actual.adapterType === expected.adapterType &&
        actual.adapterVersion === expected.adapterVersion &&
        actual.networkSelector === expected.networkSelector,
    ),
    BASELINE_ENTRIES: entriesMatch(plan.baseline),
    KEPT_ENTRIES: entriesMatch(plan.retained),
    REMOVED_ENTRIES: entriesMatch(plan.removals),
    UNRELATED_ENTRIES: entriesMatch(plan.unrelated),
    NO_UNEXPECTED_ENTRIES: result(
      unexpectedRules.copies === 0 && unexpectedServices.copies === 0,
    ),
    USER_RULES: result(isDeepStrictEqual(actual.userRules, expected.userRules)),
    BLOCKED_SERVICES: result(
      isDeepStrictEqual(
        actual.blockedServices.ids,
        expected.blockedServices.ids,
      ),
    ),
    BLOCKED_SERVICES_SCHEDULE: result(
      isDeepStrictEqual(
        actual.blockedServices.schedule,
        expected.blockedServices.schedule,
      ),
    ),
    COMPLETE_CONFIGURATION: result(observedDigest === plan.expectedDigest),
  };
  const differences = VERIFICATION_CATEGORIES.filter(
    (category) => categories[category] === 'DIFFERED',
  );
  return {
    passed: differences.length === 0,
    categories,
    differences,
    observedDigest,
    expectedDigest: plan.expectedDigest,
    missingEntries: missingRules.copies + missingServices.copies,
    unexpectedEntries: unexpectedRules.copies + unexpectedServices.copies,
    userRuleCount: actual.userRules.length,
    blockedServiceCount: actual.blockedServices.ids.length,
  };
}

/** The plan must name this attempt's target, scope and lease. */
export function planBindsAttempt(
  plan: VerificationPlan,
  binding: {
    attemptId: string;
    scopeId: string;
    policyLeaseId: string | null;
  },
): boolean {
  return (
    binding.policyLeaseId !== null &&
    plan.targetKey === ADGUARD_MVP_TARGET &&
    plan.attemptId === binding.attemptId &&
    plan.scopeId === binding.scopeId &&
    plan.policyLeaseId === binding.policyLeaseId
  );
}
