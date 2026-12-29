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
  joinCode: string;
  joinCodeExpiresAt: string;
  createdAt: string;
  openedAt: string | null;
  endedAt: string | null;
  participants: ClassroomParticipantRecord[];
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
