import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ObservedConfiguration } from '@classroomcast/shared';

export interface PreflightDecision {
  findingId: string;
  auditEventId: string;
  kind: 'USER_RULE' | 'BLOCKED_SERVICE';
  value: string;
  baselineCount: number;
  observedCount: number;
  decision: 'KEEP' | 'REMOVE';
}

export interface PreflightOperationEvidence {
  action: string;
  resultState: string;
}

export class PreflightReviewRequiredError extends Error {}
export class OperationEvidenceConflictError extends Error {}

/** Timestamp is not part of the configuration; every other observed field is. */
export function comparableConfiguration(configuration: ObservedConfiguration) {
  const { observedAt: ignored, ...rest } = configuration;
  void ignored;
  return rest;
}

export function configurationsEqual(
  a: ObservedConfiguration,
  b: ObservedConfiguration,
): boolean {
  return isDeepStrictEqual(
    comparableConfiguration(a),
    comparableConfiguration(b),
  );
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(obj[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function configurationDigest(configuration: unknown): string {
  return createHash('sha256').update(stableJson(configuration)).digest('hex');
}

/**
 * The lease's own operation records must tell one consistent story: exactly
 * one APPLY (the apply that created the lease), only known actions, and no
 * restore that already reported completion while the target is quarantined.
 * TODO(D27): result vocabulary is provisional; only COMPLETED is relied on.
 */
export function validateOperationEvidence(
  operations: readonly PreflightOperationEvidence[],
): void {
  const applies = operations.filter((op) => op.action === 'APPLY');
  if (applies.length === 0)
    throw new OperationEvidenceConflictError('Apply operation missing');
  if (applies.length > 1)
    throw new OperationEvidenceConflictError('Multiple apply operations');
  for (const op of operations) {
    if (op.action !== 'APPLY' && op.action !== 'RESTORE')
      throw new OperationEvidenceConflictError('Unknown operation action');
    if (op.action === 'RESTORE' && op.resultState === 'COMPLETED')
      throw new OperationEvidenceConflictError(
        'Restore reported completion for a quarantined lease',
      );
  }
}

type Kind = PreflightDecision['kind'];
export interface PreflightEntry {
  kind: Kind;
  value: string;
  count: number;
}

const countOf = (items: readonly string[], value: string) =>
  items.filter((item) => item === value).length;

function entries(kind: Kind, items: readonly string[]): PreflightEntry[] {
  return [...new Set(items)].map((value) => ({
    kind,
    value,
    count: countOf(items, value),
  }));
}

/**
 * Derive the expected final configuration from the baseline, explicit
 * decisions and the inspected live state. Nothing is inferred from a value
 * match: only entries with a recorded decision may change, and only REMOVE
 * changes anything. Entries that cannot be planned safely raise an error and
 * require a new inspection or manual review; they are never dropped silently.
 */
export function createPreflightPlan(
  baseline: ObservedConfiguration,
  current: ObservedConfiguration,
  decisions: readonly PreflightDecision[],
) {
  if (!current.protectionEnabled || !current.filteringEnabled)
    throw new PreflightReviewRequiredError('Protection disabled');
  if (
    new Set(current.blockedServices.ids).size !==
    current.blockedServices.ids.length
  )
    throw new PreflightReviewRequiredError('Duplicate blocked service');
  for (const rule of new Set(baseline.userRules))
    if (countOf(current.userRules, rule) < countOf(baseline.userRules, rule))
      throw new PreflightReviewRequiredError('Missing baseline rule');
  for (const service of baseline.blockedServices.ids)
    if (!current.blockedServices.ids.includes(service))
      throw new PreflightReviewRequiredError('Missing baseline service');

  const decided = new Set<string>();
  const key = (kind: Kind, value: string) => JSON.stringify([kind, value]);
  const nextRules = [...current.userRules];
  const nextServices = [...current.blockedServices.ids];
  const retained: PreflightDecision[] = [];
  const removals: PreflightDecision[] = [];
  for (const entry of decisions) {
    if (decided.has(key(entry.kind, entry.value)))
      throw new PreflightReviewRequiredError('Conflicting decisions');
    decided.add(key(entry.kind, entry.value));
    const actual =
      entry.kind === 'USER_RULE'
        ? current.userRules
        : current.blockedServices.ids;
    if (
      entry.baselineCount !== 0 ||
      entry.observedCount < 1 ||
      countOf(actual, entry.value) !== entry.observedCount
    )
      throw new PreflightReviewRequiredError(
        'Finding no longer matches current state',
      );
    if (entry.decision === 'KEEP') {
      retained.push(entry);
      continue;
    }
    // Identical duplicates cannot be attributed to an owner; never guess how many to remove.
    if (entry.observedCount !== 1)
      throw new PreflightReviewRequiredError(
        'Duplicate removal requires manual review',
      );
    const next = entry.kind === 'USER_RULE' ? nextRules : nextServices;
    next.splice(next.indexOf(entry.value), 1);
    removals.push(entry);
  }

  // Baseline copies are preserved as recorded; any further live copies of
  // undecided values belong to administrators and are preserved too.
  const baselineEntries = [
    ...entries('USER_RULE', baseline.userRules),
    ...entries('BLOCKED_SERVICE', baseline.blockedServices.ids),
  ];
  const unrelatedEntries = [
    ...entries('USER_RULE', current.userRules),
    ...entries('BLOCKED_SERVICE', current.blockedServices.ids),
  ]
    .filter((entry) => !decided.has(key(entry.kind, entry.value)))
    .map((entry) => {
      const prior =
        entry.kind === 'USER_RULE'
          ? baseline.userRules
          : baseline.blockedServices.ids;
      return { ...entry, count: entry.count - countOf(prior, entry.value) };
    })
    .filter((entry) => entry.count > 0);

  const expected = {
    ...comparableConfiguration(current),
    userRules: nextRules,
    blockedServices: { ...current.blockedServices, ids: nextServices },
  };
  return {
    retained,
    removals,
    untouched: {
      baseline: baselineEntries,
      unrelated: unrelatedEntries,
      blockedServicesSchedule: 'PRESERVED' as const,
    },
    expectedConfiguration: expected,
    baselineDigest: configurationDigest(comparableConfiguration(baseline)),
    currentDigest: configurationDigest(comparableConfiguration(current)),
    expectedDigest: configurationDigest(expected),
  };
}
