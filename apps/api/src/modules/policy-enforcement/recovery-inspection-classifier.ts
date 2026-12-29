import type {
  ObservedConfiguration,
  OwnedChanges,
} from '@classroomcast/shared';

export type RecoveryEntryKind = 'USER_RULE' | 'BLOCKED_SERVICE';
export interface RecoveryEntry {
  kind: RecoveryEntryKind;
  value: string;
  baselineCount: number;
  observedCount: number;
  snapshotApplied: boolean | null;
}
export interface RecoveryClassification {
  unchangedBaseline: RecoveryEntry[];
  knownClassroomCast: RecoveryEntry[];
  ambiguous: RecoveryEntry[];
  missing: RecoveryEntry[];
  unrelated: RecoveryEntry[];
}

/** A value match, even after a successful read-back, cannot establish provenance. */
export function classifyRecoveryConfiguration(
  baseline: ObservedConfiguration,
  planned: OwnedChanges,
  observed: ObservedConfiguration,
): RecoveryClassification {
  if (baseline.networkSelector !== observed.networkSelector)
    throw new Error('Snapshot selector mismatch');
  const result: RecoveryClassification = {
    unchangedBaseline: [],
    knownClassroomCast: [],
    ambiguous: [],
    missing: [],
    unrelated: [],
  };
  const changes = new Map<string, boolean | null>();
  for (const change of planned.changes) {
    const key = JSON.stringify([change.kind, change.value]);
    if (changes.has(key)) throw new Error('Duplicate planned entry');
    changes.set(key, change.applied);
  }
  for (const kind of ['USER_RULE', 'BLOCKED_SERVICE'] as const) {
    const prior =
      kind === 'USER_RULE' ? baseline.userRules : baseline.blockedServices.ids;
    const actual =
      kind === 'USER_RULE' ? observed.userRules : observed.blockedServices.ids;
    if (
      kind === 'BLOCKED_SERVICE' &&
      (new Set(prior).size !== prior.length ||
        new Set(actual).size !== actual.length)
    )
      throw new Error('Duplicate blocked service');
    const values = new Set([
      ...prior,
      ...actual,
      ...planned.changes.filter((c) => c.kind === kind).map((c) => c.value),
    ]);
    for (const value of values) {
      const baselineCount = prior.filter((v) => v === value).length;
      const observedCount = actual.filter((v) => v === value).length;
      const key = JSON.stringify([kind, value]);
      const isPlanned = changes.has(key);
      if (isPlanned && baselineCount > 0)
        throw new Error('Planned entry conflicts with baseline');
      const entry = {
        kind,
        value,
        baselineCount,
        observedCount,
        snapshotApplied: changes.get(key) ?? null,
      };
      if (baselineCount > 0 && observedCount >= baselineCount)
        result.unchangedBaseline.push(entry);
      if (baselineCount > observedCount || (isPlanned && observedCount === 0))
        result.missing.push(entry);
      if (isPlanned && observedCount > 0) result.ambiguous.push(entry);
      if (!isPlanned && observedCount > baselineCount)
        result.unrelated.push(entry);
    }
  }
  return result;
}
