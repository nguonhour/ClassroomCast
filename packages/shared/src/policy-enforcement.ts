// Shared policy apply, verification, restoration, and reconciliation contracts
// aligned with docs/database/detailed-database-design.md (`PolicyLease`,
// `PolicyOperation`), docs/architecture/05-api-design.md, and
// docs/superpowers/specs/2026-12-20-policy-snapshot-format-design.md.

export type PolicyAdapterType = 'ADGUARD_HOME';

export interface ObservedBlockedServices {
  ids: string[];
  schedule: Record<string, unknown>;
}

/**
 * Pre-class or live AdGuard Home configuration snapshot persisted in
 * `PolicyLease.originalConfiguration` (T16.78, T16.79).
 */
export interface ObservedConfiguration {
  schemaVersion: 1;
  adapterType: PolicyAdapterType;
  adapterVersion: string;
  networkSelector: string;
  observedAt: string;
  protectionEnabled: boolean;
  filteringEnabled: boolean;
  userRules: string[];
  blockedServices: ObservedBlockedServices;
}

export type OwnedChangeKind = 'USER_RULE' | 'BLOCKED_SERVICE';

export interface OwnedChange {
  kind: OwnedChangeKind;
  value: string;
  /**
   * `null`: saved, not yet confirmed by read-back (remove if present on restore)
   * `true`: confirmed present by read-back (remove if present on restore)
   * `false`: not applied or confirmed removed (leave untouched on restore)
   */
  applied: boolean | null;
}

/**
 * ClassroomCast-owned change list persisted in `PolicyLease.ownedChanges`
 * (T16.87). Intended/desired settings = `originalConfiguration` + `ownedChanges`.
 */
export interface OwnedChanges {
  schemaVersion: 1;
  changes: OwnedChange[];
}

// TODO(D27): exact lease and operation state vocabularies remain provisional
// pending final D27 approval.
export type PolicyLeaseState =
  | 'APPLYING'
  | 'VERIFIED'
  | 'DEGRADED'
  | 'RESTORING'
  | 'RESTORED'
  | 'UNRESOLVED';

export type PolicyOperationAction =
  'APPLY' | 'RESTORE' | 'RECONCILE_APPLY' | 'RECONCILE_RESTORE';

export type PolicyOperationResultState =
  'PENDING' | 'COMPLETED' | 'FAILED' | 'UNRESOLVED';

/**
 * Distinct status values exposed to the UI (T16.86) so desired, applying,
 * verified, degraded, failed, restoring, restored, and unresolved are never
 * conflated.
 */
export type PolicyUiStatus =
  | 'NOT_APPLIED'
  | 'DESIRED'
  | 'APPLYING'
  | 'VERIFIED'
  | 'DEGRADED'
  | 'FAILED'
  | 'RESTORING'
  | 'RESTORED'
  | 'UNRESOLVED';

export interface PolicyStatusFlags {
  desired: boolean;
  applying: boolean;
  verified: boolean;
  degraded: boolean;
  failed: boolean;
  restoring: boolean;
  restored: boolean;
  unresolved: boolean;
}

/**
 * `REWRITTEN` means an enabled AdGuard DNS rewrite answered the query. It is
 * never treated as `BLOCKED` or `ALLOWED` (T16.82).
 */
export type DomainProbeOutcome = 'BLOCKED' | 'ALLOWED' | 'REWRITTEN' | 'ERROR';

/**
 * Whether a `BLOCKED` observation was attributed, through the AdGuard query
 * log, to a filtering rule owned by the active policy lease. A blocking-shaped
 * DNS answer alone never proves ClassroomCast enforcement, so a blocked check
 * passes only with `RULE_MATCHED`.
 * - `RULE_MATCHED`: every recent filtered entry for the domain names exactly
 *   one custom rule, and that rule is a USER_RULE the lease owns and applied.
 * - `NOT_OWNED`: the domain was filtered by a rule the lease does not own
 *   (a filter list, a pre-existing identical rule, or another lease's rule).
 * - `AMBIGUOUS`: an entry names several rules, or entries disagree.
 * - `NOT_FOUND`: no recent filtered entry for the domain.
 * - `UNAVAILABLE`: the query log could not be read.
 * - `NOT_CHECKED`: no lease ownership was supplied, so nothing was attributed.
 */
export type DomainProbeRuleCorrelation =
  | 'RULE_MATCHED'
  | 'NOT_OWNED'
  | 'AMBIGUOUS'
  | 'NOT_FOUND'
  | 'UNAVAILABLE'
  | 'NOT_CHECKED';

export interface DomainProbeResult {
  domain: string;
  expected: 'BLOCKED' | 'ALLOWED';
  observed: DomainProbeOutcome;
  passed: boolean;
  answers: string[];
  reason?: string;
  checkedAt: string;
  /** AdGuard `blocking_mode` used to classify the answer, when it was read. */
  blockingMode?: string;
  /** Present only when `observed` is `BLOCKED`. */
  ruleCorrelation?: DomainProbeRuleCorrelation;
}

export interface ReadBackVerification {
  passed: boolean;
  protectionEnabled: boolean;
  filteringEnabled: boolean;
  missingOwnedChanges: OwnedChange[];
  remainingOwnedChanges: OwnedChange[];
  missingBaselineRules: string[];
  missingBaselineServices: string[];
  externalAdditions: string[];
  checkedAt: string;
}

export interface PolicyVerificationSummary {
  readBack: ReadBackVerification | null;
  blockedDomainCheck: DomainProbeResult | null;
  allowedExceptionCheck: DomainProbeResult | null;
  restoreBaselineMatched: boolean | null;
  checkedAt: string | null;
}

export interface PolicyOperationRecord {
  id: string;
  policyLeaseId: string;
  operationId: string;
  action: PolicyOperationAction | string;
  requestedState: string;
  acceptedState: string | null;
  observedState: string | null;
  verifiedState: string | null;
  resultState: PolicyOperationResultState | string;
  retryCount: number;
  requestedAt: string;
  completedAt: string | null;
  verifiedAt: string | null;
  externalOperationReference: string | null;
}

export interface PolicyDesiredSummary {
  classroomSessionId: string;
  policyProfileId: string;
  policyProfileName: string;
  policyVersionId: string;
  versionNumber: number;
  originalConfiguration: ObservedConfiguration | null;
  ownedChanges: OwnedChanges | null;
}

export interface PolicyLeaseSummary {
  id: string;
  classroomSessionId: string;
  scopeId: string;
  policyVersionId: string;
  leaseState: PolicyLeaseState | string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScopePolicyStatusResponse {
  scopeId: string;
  scopeName: string;
  adapterType: string;
  networkSelector: string;
  uiStatus: PolicyUiStatus;
  statusFlags: PolicyStatusFlags;
  desired: PolicyDesiredSummary | null;
  lease: PolicyLeaseSummary | null;
  latestOperation: PolicyOperationRecord | null;
  verification: PolicyVerificationSummary;
  /** The active lease has passed `expiresAt`. Time never removes it (D04). */
  leaseExpired?: boolean;
}

export interface PolicyOperationStatusResponse {
  scopeId: string;
  uiStatus: PolicyUiStatus;
  statusFlags: PolicyStatusFlags;
  desired: PolicyDesiredSummary;
  lease: PolicyLeaseSummary;
  operation: PolicyOperationRecord;
  verification: PolicyVerificationSummary;
}

export interface EnforcementHealthResponse {
  status: 'up' | 'degraded' | 'down';
  adapterType: PolicyAdapterType;
  reachable: boolean;
  protectionEnabled: boolean | null;
  filteringEnabled: boolean | null;
  version: string | null;
  checkedAt: string;
  message?: string;
}

export interface ApplyScopePolicyRequest {
  classroomSessionId: string;
  operationId?: string;
  policyProfileId?: string;
  expiresAt?: string;
  blockedVerifyDomain?: string;
  allowedVerifyDomain?: string;
}

export interface RestoreScopePolicyRequest {
  leaseId?: string;
  operationId?: string;
  blockedVerifyDomain?: string;
  allowedVerifyDomain?: string;
}

export interface ReconcileScopePolicyRequest {
  leaseId?: string;
  operationId?: string;
  retry?: boolean;
  blockedVerifyDomain?: string;
  allowedVerifyDomain?: string;
}
