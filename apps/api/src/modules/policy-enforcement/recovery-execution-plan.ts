import type { ObservedConfiguration } from '@classroomcast/shared';
import {
  comparableConfiguration,
  configurationDigest,
} from './recovery-preflight-plan';

/** The stored plan is untrusted JSON; these errors never carry its values. */
export class ExecutionPlanInvalidError extends Error {}
export class ExecutionStartingStateChangedError extends Error {}
export class UnsafeRemovalError extends Error {}

export type RemovalKind = 'USER_RULE' | 'BLOCKED_SERVICE';

export interface StoredRemoval {
  findingId: string;
  auditEventId: string;
  kind: RemovalKind;
  value: string;
  baselineCount: number;
  observedCount: number;
  decision: 'REMOVE';
}

export interface StoredEntry {
  kind: RemovalKind;
  value: string;
}

export interface StoredExecutionPlan {
  id: string;
  attemptId: string;
  scopeId: string;
  inspectionRevision: number;
  currentDigest: string;
  expectedDigest: string;
  removals: StoredRemoval[];
  retained: StoredEntry[];
  baseline: StoredEntry[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isKind = (value: unknown): value is RemovalKind =>
  value === 'USER_RULE' || value === 'BLOCKED_SERVICE';
const isString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;
const isDigest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

function entries(raw: unknown): StoredEntry[] {
  if (!Array.isArray(raw)) throw new ExecutionPlanInvalidError('entries');
  return raw.map((item) => {
    if (!isRecord(item) || !isKind(item.kind) || !isString(item.value))
      throw new ExecutionPlanInvalidError('entry');
    return { kind: item.kind, value: item.value };
  });
}

/** Validate the fields execution relies on; anything else in the plan is ignored. */
export function parseStoredPlan(raw: unknown): StoredExecutionPlan {
  if (!isRecord(raw) || raw.schemaVersion !== 1)
    throw new ExecutionPlanInvalidError('plan');
  const untouched = raw.untouched;
  if (
    !isString(raw.id) ||
    !isString(raw.attemptId) ||
    !isString(raw.scopeId) ||
    typeof raw.inspectionRevision !== 'number' ||
    !Number.isSafeInteger(raw.inspectionRevision) ||
    !isDigest(raw.currentDigest) ||
    !isDigest(raw.expectedDigest) ||
    !Array.isArray(raw.removals) ||
    !isRecord(untouched)
  )
    throw new ExecutionPlanInvalidError('plan fields');
  const removals = raw.removals.map((item): StoredRemoval => {
    if (
      !isRecord(item) ||
      !isString(item.findingId) ||
      !isString(item.auditEventId) ||
      !isKind(item.kind) ||
      !isString(item.value) ||
      item.decision !== 'REMOVE' ||
      typeof item.baselineCount !== 'number' ||
      typeof item.observedCount !== 'number'
    )
      throw new ExecutionPlanInvalidError('removal');
    return {
      findingId: item.findingId,
      auditEventId: item.auditEventId,
      kind: item.kind,
      value: item.value,
      baselineCount: item.baselineCount,
      observedCount: item.observedCount,
      decision: 'REMOVE',
    };
  });
  return {
    id: raw.id,
    attemptId: raw.attemptId,
    scopeId: raw.scopeId,
    inspectionRevision: raw.inspectionRevision,
    currentDigest: raw.currentDigest,
    expectedDigest: raw.expectedDigest,
    removals,
    retained: entries(raw.retained),
    baseline: entries(untouched.baseline),
  };
}

export interface RecoveryWrites {
  /** The complete next user-rule list, or null when no rule is removed. */
  userRules: string[] | null;
  /** The complete next blocked-service list with the live schedule, or null. */
  blockedServices: { ids: string[]; schedule: Record<string, unknown> } | null;
  ruleRemovals: number;
  serviceRemovals: number;
}

const countOf = (items: readonly string[], value: string) =>
  items.filter((item) => item === value).length;

/**
 * Derive the only writes execution may send. AdGuard replaces each list as a
 * whole, so the next list is the live list just read, with exactly one copy of
 * each approved removal taken out. Nothing else changes:
 *
 * - The live configuration must still be the plan's starting state (digest).
 * - Each removal must be an approved REMOVE of an entry absent from the
 *   baseline and present exactly once; duplicates are never guessed at.
 * - No removal may also be retained (KEEP) or a baseline entry.
 * - The result must equal the plan's expected final configuration (digest).
 */
export function planRecoveryWrites(
  live: ObservedConfiguration,
  plan: StoredExecutionPlan,
): RecoveryWrites {
  if (!live.protectionEnabled || !live.filteringEnabled)
    throw new ExecutionStartingStateChangedError('protection disabled');
  if (configurationDigest(comparableConfiguration(live)) !== plan.currentDigest)
    throw new ExecutionStartingStateChangedError('starting state changed');
  const key = (kind: RemovalKind, value: string) =>
    JSON.stringify([kind, value]);
  const protectedKeys = new Set(
    [...plan.retained, ...plan.baseline].map((e) => key(e.kind, e.value)),
  );
  const seen = new Set<string>();
  const nextRules = [...live.userRules];
  const nextServices = [...live.blockedServices.ids];
  let ruleRemovals = 0;
  let serviceRemovals = 0;
  for (const removal of plan.removals) {
    const k = key(removal.kind, removal.value);
    if (seen.has(k)) throw new UnsafeRemovalError('duplicate removal');
    seen.add(k);
    if (protectedKeys.has(k))
      throw new UnsafeRemovalError('removal of a protected entry');
    const list = removal.kind === 'USER_RULE' ? nextRules : nextServices;
    if (
      removal.baselineCount !== 0 ||
      removal.observedCount !== 1 ||
      countOf(list, removal.value) !== 1
    )
      throw new UnsafeRemovalError('ambiguous occurrence');
    list.splice(list.indexOf(removal.value), 1);
    if (removal.kind === 'USER_RULE') ruleRemovals += 1;
    else serviceRemovals += 1;
  }
  const expected = {
    ...comparableConfiguration(live),
    userRules: nextRules,
    blockedServices: { ...live.blockedServices, ids: nextServices },
  };
  if (configurationDigest(expected) !== plan.expectedDigest)
    throw new UnsafeRemovalError('result differs from the expected state');
  return {
    userRules: ruleRemovals ? nextRules : null,
    blockedServices: serviceRemovals
      ? { ids: nextServices, schedule: { ...live.blockedServices.schedule } }
      : null,
    ruleRemovals,
    serviceRemovals,
  };
}
