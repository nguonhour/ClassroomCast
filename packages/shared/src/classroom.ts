import type { AttendanceSummary } from './attendance.js';

// Shared classroom UI/API contracts aligned with docs/database/detailed-database-design.md
// and docs/architecture/05-api-design.md.
// TODO(D27): classroom/broadcast/policy state vocabularies are candidate sets
// pending final approval in the decision log.

export type ClassroomState = 'CREATED' | 'OPEN' | 'ENDING' | 'ENDED';

export type AdmissionMode = 'MANUAL' | 'AUTO';

export type ClassroomSharingState =
  | 'NOT_SHARING'
  | 'STARTING'
  | 'LIVE'
  | 'PAUSED'
  | 'STOPPING'
  | 'STOPPED'
  | 'PROBLEM';

export type ClassroomNetworkState =
  | 'NO_RESTRICTIONS'
  | 'APPLYING'
  | 'VERIFIED'
  | 'CHECK_FAILED'
  | 'RESTORING'
  | 'RESTORED'
  | 'RESTORE_FAILED';

export type WaitingParticipantState =
  'PENDING' | 'ADMITTED' | 'REJECTED' | 'REMOVED' | 'BLOCKED';

export type StudentConnectionState =
  'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';

export interface EnforcementScopeOption {
  id: string;
  name: string;
  networkSelector: string;
  wifiSsid?: string;
}

export interface PolicyProfileOption {
  id: string;
  name: string;
  versionNumber: number;
  summary: string;
}

export interface ClassroomParticipantRecord {
  id: string;
  displayName: string;
  admissionState: WaitingParticipantState;
  connectionState: StudentConnectionState;
  requestedAt: string;
  admittedAt: string | null;
  rejectedAt: string | null;
}

export interface ClassroomRecord {
  id: string;
  title: string;
  description: string | null;
  capacity: number;
  scopeId: string;
  scopeName: string;
  wifiSsid: string;
  policyProfileId: string | null;
  policyProfileName: string | null;
  admissionMode: AdmissionMode;
  classroomState: ClassroomState;
  sharingState: ClassroomSharingState;
  networkState: ClassroomNetworkState;
  mediaClosureUnresolved?: boolean;
  /** D04: what the class's latest lease means on the network. */
  restrictionStatus?: ClassroomRestrictionStatus;
  /** D04: something this class applied may still be on the network. */
  restorationRequired?: boolean;
  /** D04: restrictions are applied and verified (lease VERIFIED only). */
  restrictionsActive?: boolean;
  /** Set while a class that has not started holds restrictions (D04 item 6). */
  requiredAction?: ClassroomRequiredAction | null;
  /** The class's active lease has passed its expiry; restrictions stay (D04). */
  leaseExpired?: boolean;
  joinCode: string;
  joinCodeExpiresAt: string;
  createdAt: string;
  openedAt: string | null;
  endedAt: string | null;
  participants: ClassroomParticipantRecord[];
}

/**
 * D04: the class's restrictions as the API knows them, kept apart from the
 * SKILL §4 network label. Only `VERIFIED` means restrictions are active.
 * - `NONE`: the class never applied restrictions.
 * - `APPLYING`: a Start is writing them.
 * - `VERIFIED`: applied and verified; active.
 * - `NOT_VERIFIED`: written, but the check failed; not reported as active.
 * - `OUTCOME_UNCERTAIN`: an APPLY or restore had an unknown result; a
 *   network administrator must recover it.
 * - `RESTORING`: being removed.
 * - `RESTORED`: removed and the restore verified.
 */
export type ClassroomRestrictionStatus =
  | 'NONE'
  | 'APPLYING'
  | 'VERIFIED'
  | 'NOT_VERIFIED'
  | 'OUTCOME_UNCERTAIN'
  | 'RESTORING'
  | 'RESTORED';

/**
 * D04: what the teacher must do for a class that has not started but whose
 * Start changed the network. `CANCEL_TO_RESTORE`: restrictions were written
 * (verified or not) and stay until the teacher cancels, which restores and
 * verifies the network. `NETWORK_ADMIN_REQUIRED`: the outcome of a network
 * change is unknown; a network administrator must recover it, and nothing is
 * retried automatically.
 */
export type ClassroomRequiredAction =
  'CANCEL_TO_RESTORE' | 'NETWORK_ADMIN_REQUIRED';

/** Why the D04 opening gate kept a restricted class closed. */
export type ClassroomOpenRefusalReason =
  | 'CLASSROOM_STATE_CHANGED'
  | 'TARGET_OWNED'
  | 'LEASE_NOT_VERIFIED'
  | 'VERIFICATION_NOT_CURRENT'
  | 'PROFILE_CHANGED'
  | 'LEASE_EXPIRING'
  | 'OTHER_CLASSROOM_OPEN'
  | 'JOIN_CODE_EXPIRED'
  | 'SCOPE_ACCESS_DENIED'
  | 'ACCESS_DENIED';

/** 409 body when the opening gate refuses (D04 plan section 7). */
export interface ClassroomOpenRefusal {
  code: 'CLASSROOM_OPEN_REFUSED';
  reason: ClassroomOpenRefusalReason;
  message: string;
  classroomState: ClassroomState;
  networkState: ClassroomNetworkState;
  restrictionStatus: ClassroomRestrictionStatus;
  restorationRequired: boolean;
  restrictionsActive: boolean;
  requiredAction: ClassroomRequiredAction | null;
}

/**
 * What a refused restricted Start did to the network (D04 plan section 10).
 * - `NOT_ATTEMPTED`: refused by an authorization, class, profile or target
 *   check; nothing was written to AdGuard.
 * - `NO_CHANGE`: APPLY began (for example AdGuard was unavailable, filtering
 *   was off, or the network changed while it was read) but stopped before any
 *   rule was written.
 * - `OUTCOME_UNCERTAIN`: AdGuard may have been changed; a network
 *   administrator must recover it. Never retried automatically.
 * - `NOT_VERIFIED`: rules were written but the check failed; Cancel removes them.
 * - `APPLIED_NOT_OPENED`: restrictions were applied and verified, but the class
 *   could not open; Cancel removes them.
 * - `RESTORED`: the class was cancelled while starting and its restrictions
 *   were removed again.
 */
export type ClassroomStartOutcome =
  | 'NOT_ATTEMPTED'
  | 'NO_CHANGE'
  | 'OUTCOME_UNCERTAIN'
  | 'NOT_VERIFIED'
  | 'APPLIED_NOT_OPENED'
  | 'RESTORED';

/** Top-level refusal codes of a restricted Start (D04 plan section 10). */
export type ClassroomStartRefusalCode =
  | 'CLASSROOM_NOT_FOUND'
  | 'CLASSROOM_NOT_STARTABLE'
  | 'RESTRICTIONS_ALREADY_PRESENT'
  | 'JOIN_CODE_EXPIRED'
  | 'ACCESS_DENIED'
  | 'SCOPE_ACCESS_DENIED'
  | 'SCOPE_INACTIVE'
  | 'POLICY_PROFILE_REQUIRED'
  | 'INVALID_POLICY_PROFILE'
  | 'POLICY_NOT_VERIFIABLE'
  | 'ADGUARD_TARGET_BUSY'
  | 'OTHER_CLASSROOM_OPEN'
  | 'RESTRICTION_APPLY_FAILED'
  | 'RESTRICTION_OUTCOME_UNCERTAIN'
  | 'RESTRICTION_VERIFICATION_FAILED'
  | 'CLASSROOM_OPEN_REFUSED';

/**
 * Body of a refused restricted Start. `restrictionsActive` is true only for a
 * verified lease; `networkState` and `requiredAction` describe anything else
 * left on the network. `reason` is the underlying refusal (an opening-gate
 * reason or the policy error code), or null.
 */
export interface ClassroomStartRefusal {
  code: ClassroomStartRefusalCode;
  outcome: ClassroomStartOutcome;
  reason: ClassroomOpenRefusalReason | string | null;
  message: string;
  classroomState: ClassroomState;
  networkState: ClassroomNetworkState;
  restrictionStatus: ClassroomRestrictionStatus;
  restorationRequired: boolean;
  restrictionsActive: boolean;
  requiredAction: ClassroomRequiredAction | null;
}

/**
 * `200` result of `GET /api/sessions` (T21.01, T21.03): one page of the
 * teacher's classes, newest first.
 */
export interface ClassroomListResponse {
  sessions: ClassroomRecord[];
  /** Classes that match the search, on every page together. */
  total: number;
  /** Pass as `cursor` for the next page; `null` on the last one. */
  nextCursor: string | null;
}

/**
 * `200` result of `GET /api/sessions/:id/summary` (T21.06): the details of a
 * class and how each part of it turned out. Class, sharing and network
 * results stay separate. Available in any class state.
 */
export interface ClassroomSummaryResponse extends Omit<
  ClassroomRecord,
  'participants'
> {
  teacherName: string;
  /**
   * Profile version of the latest attempt to restrict this class, or `null`.
   * `networkState` says how that attempt turned out.
   */
  policyVersionNumber: number | null;
  /** Guests by their latest admission state. */
  participantCounts: Record<WaitingParticipantState, number>;
  attendance: AttendanceSummary;
}

export interface CreateClassroomRequest {
  title: string;
  description?: string;
  capacity: number;
  scopeId: string;
  policyProfileId: string | null;
  admissionMode: AdmissionMode;
}

export interface UpdateClassroomRequest {
  title?: string;
  description?: string | null;
  capacity?: number;
  policyProfileId?: string | null;
  admissionMode?: AdmissionMode;
}
