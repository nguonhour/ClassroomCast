import type {
  AffectedClientAdGuardObservation,
  AffectedClientProbeOutcome,
  AffectedClientResult,
} from '@classroomcast/shared';
import type { AdGuardQueryLogEntrySummary } from './adguard.client';

/**
 * Affected-client probe evidence (T16.82 Phase 2).
 *
 * A device probes a unique hostname (`ccp-<nonce>.<blocked domain>`) that only
 * it was given, so the AdGuard query-log entry for that exact name identifies
 * the device's query without using its client address. This module is separate
 * from the API-host correlation in `dns-verification.service.ts`, which it does
 * not change.
 */

/** Record types a browser sends when it opens a hostname. */
const PROBE_QUESTION_TYPES = new Set(['A', 'AAAA', 'HTTPS']);
const FILTERED_BY_RULE_REASON = 'FilteredBlackList';
/** Matches exactly the block rules ClassroomCast compiles: `||domain^`. */
const OWNED_BLOCK_RULE = /^\|\|([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\^$/;

export type ClientProbeObservation = Exclude<
  AffectedClientAdGuardObservation,
  'UNAVAILABLE' | 'NOT_CHECKED'
>;

export interface ClientProbeCorrelationCriteria {
  /** The unique probe hostname issued to this device. */
  hostname: string;
  /** Applied block rules (`||domain^`) owned by the active lease. */
  ownedBlockRules: ReadonlySet<string>;
  /** Accepted observation window, in epoch milliseconds. */
  windowStartMs: number;
  windowEndMs: number;
}

type EntryAttribution = 'OWNED' | 'NOT_OWNED' | 'AMBIGUOUS';

/** The domain a ClassroomCast block rule covers, or null for any other rule. */
export function blockRuleDomain(rule: string): string | null {
  return OWNED_BLOCK_RULE.exec(rule)?.[1] ?? null;
}

function attributeFiltered(
  entry: AdGuardQueryLogEntrySummary,
  ownedBlockRules: ReadonlySet<string>,
): EntryAttribution {
  if (entry.ruleTexts.length > 1) return 'AMBIGUOUS';
  const [rule] = entry.ruleTexts;
  const owned =
    rule !== undefined &&
    entry.reason === FILTERED_BY_RULE_REASON &&
    entry.customRuleTexts.length === 1 &&
    entry.customRuleTexts[0] === rule &&
    ownedBlockRules.has(rule);
  return owned ? 'OWNED' : 'NOT_OWNED';
}

/**
 * Decides what AdGuard observed for one device's probe hostname. Only entries
 * for exactly that hostname, of a browser record type, inside the window count.
 * Any unfiltered answer means the device was not blocked. Every filtered entry
 * must name exactly one custom rule that the lease owns and applied.
 */
export function evaluateClientProbeCorrelation(
  entries: readonly AdGuardQueryLogEntrySummary[],
  criteria: ClientProbeCorrelationCriteria,
): ClientProbeObservation {
  const candidates = entries.filter((entry) => {
    const time = entry.time ? Date.parse(entry.time) : NaN;
    return (
      entry.questionName?.toLowerCase() === criteria.hostname &&
      entry.questionType !== null &&
      PROBE_QUESTION_TYPES.has(entry.questionType) &&
      Number.isFinite(time) &&
      time >= criteria.windowStartMs &&
      time <= criteria.windowEndMs
    );
  });
  if (candidates.length === 0) return 'NOT_OBSERVED';
  if (candidates.some((entry) => !entry.reason.startsWith('Filtered'))) {
    return 'NOT_FILTERED';
  }
  const attributions = new Set(
    candidates.map((entry) =>
      attributeFiltered(entry, criteria.ownedBlockRules),
    ),
  );
  if (attributions.has('AMBIGUOUS') || attributions.size > 1) {
    return 'AMBIGUOUS';
  }
  return attributions.has('OWNED')
    ? 'OWNED_RULE_FILTERED'
    : 'FILTERED_NOT_OWNED';
}

/**
 * Combines server-observed AdGuard evidence with the untrusted client report.
 * The client report can only turn a result into a failure or an inconclusive
 * result; only AdGuard evidence of the owned rule can make a pass.
 */
export function classifyAffectedClient(input: {
  leaseChanged: boolean;
  adguardObserved: AffectedClientAdGuardObservation;
  clientReported: AffectedClientProbeOutcome;
}): AffectedClientResult {
  // A restored or replaced lease no longer describes what the device should
  // experience, so nothing about this probe can be judged.
  if (input.leaseChanged) return 'INCONCLUSIVE';
  if (input.clientReported === 'REACHABLE') return 'OPENED_ON_DEVICE';
  switch (input.adguardObserved) {
    case 'NOT_OBSERVED':
      return 'NOT_USING_CLASSROOM_DNS';
    case 'NOT_FILTERED':
      return 'NOT_BLOCKED';
    case 'FILTERED_NOT_OWNED':
    case 'AMBIGUOUS':
      return 'NOT_ATTRIBUTED';
    case 'OWNED_RULE_FILTERED':
      return input.clientReported === 'UNREACHABLE' ||
        input.clientReported === 'TIMED_OUT'
        ? 'CONFIRMED_BLOCKED'
        : 'INCONCLUSIVE';
    default:
      return 'INCONCLUSIVE';
  }
}
