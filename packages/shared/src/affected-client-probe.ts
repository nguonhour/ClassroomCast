// Affected-client probe contracts (T16.82 Phase 2).
//
// These results describe what admitted student devices experienced. They are a
// separate evidence channel from the API-host DNS checks in
// `PolicyVerificationSummary` and never change lease or operation state.

/** Marks evidence gathered from admitted student devices, never the API host. */
export type AffectedClientEvidenceSource = 'AFFECTED_CLIENT';

/**
 * Per-device result. Only `CONFIRMED_BLOCKED` is a pass: AdGuard logged the
 * device's unique probe hostname filtered by an applied rule of the active
 * lease, and the device did not reach the site.
 */
export type AffectedClientResult =
  | 'CONFIRMED_BLOCKED'
  | 'OPENED_ON_DEVICE'
  | 'NOT_USING_CLASSROOM_DNS'
  | 'NOT_BLOCKED'
  | 'NOT_ATTRIBUTED'
  | 'INCONCLUSIVE';

/** What the AdGuard query log showed for the device's unique probe hostname. */
export type AffectedClientAdGuardObservation =
  | 'OWNED_RULE_FILTERED'
  | 'FILTERED_NOT_OWNED'
  | 'AMBIGUOUS'
  | 'NOT_FILTERED'
  | 'NOT_OBSERVED'
  | 'UNAVAILABLE'
  | 'NOT_CHECKED';

/** What the device's browser reported. Untrusted: it can never make a pass. */
export type AffectedClientProbeOutcome =
  'UNREACHABLE' | 'TIMED_OUT' | 'REACHABLE' | 'NOT_RUN';

export type AffectedClientReportedOutcome =
  AffectedClientProbeOutcome | 'NO_REPORT';

export interface AffectedClientDeviceResult {
  /** 1-based device number within the round. Devices are never named. */
  device: number;
  result: AffectedClientResult | 'PENDING';
  adguardObserved: AffectedClientAdGuardObservation;
  clientReported: AffectedClientReportedOutcome;
  checkedAt: string | null;
}

export type AffectedClientResultCounts = Record<
  AffectedClientResult | 'PENDING',
  number
>;

export interface StartPolicyProbeRoundRequest {
  /** Must be a domain blocked by an applied rule of the active lease. */
  domain?: string;
}

export interface PolicyProbeRoundResponse {
  roundId: string;
  classroomSessionId: string;
  policyLeaseId: string;
  probedDomain: string;
  status: 'RUNNING' | 'COMPLETE';
  startedAt: string;
  expiresAt: string;
  selectedDevices: number;
  devices: AffectedClientDeviceResult[];
  counts: AffectedClientResultCounts;
  source: AffectedClientEvidenceSource;
}

/** Sent only to the sockets of participants selected for a round. */
export interface PolicyProbeRequestNotice {
  classroomSessionId: string;
  roundId: string;
  expiresAt: string;
}

export interface IssuePolicyProbeRequest {
  roundId: string;
}

export interface PolicyProbeChallengeResponse {
  probeId: string;
  probeUrl: string;
  expiresAt: string;
  timeoutMs: number;
}

export interface PolicyProbeResultRequest {
  clientOutcome: AffectedClientProbeOutcome;
  elapsedMs: number;
}

export interface PolicyProbeResultResponse {
  recorded: true;
}
