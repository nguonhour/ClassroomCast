/**
 * A teacher's action on a participant: decide on a waiting student, or
 * remove or block one (T16.03, T16.04).
 */
export type ParticipantAction = 'APPROVE' | 'REJECT' | 'REMOVE' | 'BLOCK';

/** Body of `POST /api/sessions/:id/participants/:pid/actions`. */
export interface ParticipantActionRequest {
  action: ParticipantAction;
  /**
   * REMOVE and BLOCK only: 1–128 characters. Sending the same value again
   * returns the earlier result. The server makes one when it is absent.
   */
  operationId?: string;
}

/**
 * Whether a removed or blocked student's video access ended: `ENDED` once
 * the media server confirmed it, `UNRESOLVED` when it did not (yet), and
 * `NONE` when the student held no access (removed or declined before).
 */
export type MediaAccessResult = 'ENDED' | 'UNRESOLVED' | 'NONE';

/** `200` result: the student's new admission state. Times are ISO 8601. */
export type ParticipantActionResponse =
  | { participantId: string; admissionState: 'ADMITTED'; admittedAt: string }
  | { participantId: string; admissionState: 'REJECTED'; rejectedAt: string }
  | {
      participantId: string;
      admissionState: 'REMOVED';
      removedAt: string;
      mediaAccess: MediaAccessResult;
      operationId: string;
    }
  | {
      participantId: string;
      admissionState: 'BLOCKED';
      blockedAt: string;
      mediaAccess: MediaAccessResult;
      operationId: string;
    };

/**
 * `code` of an error body. `400 INVALID_REQUEST`, `403 ACCESS_DENIED` (the
 * class belongs to another teacher) and `404 NOT_FOUND`; every other code
 * is a `409`: the decision no longer applies and nothing changed.
 */
export type ParticipantActionErrorCode =
  | 'INVALID_REQUEST'
  | 'ACCESS_DENIED'
  | 'NOT_FOUND'
  /** The student is no longer waiting (already admitted, rejected, ...). */
  | 'NOT_PENDING'
  /** The class has not started, or is ending or ended. */
  | 'CLASS_NOT_OPEN'
  /** Admitted students fill every seat; the student keeps waiting. */
  | 'CLASS_FULL'
  /** The class join code has expired; the student keeps waiting. */
  | 'CODE_EXPIRED'
  /** This browser is blocked in this class; the student keeps waiting. */
  | 'BLOCKED'
  /** REMOVE or BLOCK does not apply to the participant's current state. */
  | 'NOT_ALLOWED'
  /** The operationId was already used for another action or participant. */
  | 'OPERATION_ID_REUSED';

/** A student's admission state in one class. */
export type AdmissionState =
  'PENDING' | 'ADMITTED' | 'REJECTED' | 'REMOVED' | 'BLOCKED';

/** Whether a student's browser is connected; independent of admission. */
export type ConnectionState = 'CONNECTED' | 'DISCONNECTED';

/**
 * One participant as the owning teacher sees it (T16.01, T16.02). Times are
 * ISO 8601, or `null` when the event has not happened.
 */
export interface ParticipantSummary {
  participantId: string;
  displayName: string | null;
  admissionState: AdmissionState;
  connectionState: ConnectionState;
  requestedAt: string;
  admittedAt: string | null;
  rejectedAt: string | null;
  removedAt: string | null;
  blockedAt: string | null;
  lastSeenAt: string | null;
  /**
   * Outcome of the latest REMOVE, BLOCK or media revoke of this participant,
   * so a teacher still sees an unresolved removal after a reload, and sees it
   * end once a retry is confirmed (UI08 "Video access").
   * `null` when the participant was never removed or blocked.
   */
  mediaAccess: MediaAccessResult | null;
}

/**
 * `200` result of `GET /api/sessions/:id/participants` (T21.02, T21.03): one
 * page, oldest request first.
 */
export interface ParticipantListResponse {
  participants: ParticipantSummary[];
  /** Participants that match the search, on every page together. */
  total: number;
  /** Pass as `cursor` for the next page; `null` on the last one. */
  nextCursor: string | null;
}

/**
 * `code` of a participant list or detail error body: `400 INVALID_REQUEST`,
 * `403 ACCESS_DENIED` (another teacher's class) and `404 NOT_FOUND`.
 */
export type ParticipantReadErrorCode =
  'INVALID_REQUEST' | 'ACCESS_DENIED' | 'NOT_FOUND';

/** Where the class is, as a student needs to know it. */
export type ClassState = 'NOT_STARTED' | 'OPEN' | 'ENDED';

/** Body of `POST /api/sessions/join`. */
export interface JoinRequest {
  code: string;
  displayName: string;
  /**
   * What the student typed as their student number, such as `WPA-008`; any
   * letter case, and the dash may be missing. Only used to match the expected
   * roster (D32). Leave it out to keep the one sent before; blank clears it.
   */
  studentReference?: string | null;
  /**
   * A UUID the browser makes before its first submit (`crypto.randomUUID()`)
   * and sends again, unchanged, on every retry until it gets an answer. A
   * retry whose first response and cookie were lost then returns the same
   * participant instead of a second one. Ignored when the browser already
   * sends the `student_pending` cookie.
   */
  requestKey?: string;
}

/**
 * `200` result of a join. Sets the `student_pending` cookie: the pending
 * credential this browser keeps for the class. Asking again from the same
 * browser returns the same participant. Times are ISO 8601.
 */
export type JoinResponse =
  | {
      participantId: string;
      classroomSessionId: string;
      admissionState: 'PENDING';
      classState: 'NOT_STARTED' | 'OPEN';
      requestedAt: string;
    }
  | {
      participantId: string;
      classroomSessionId: string;
      admissionState: 'ADMITTED';
      classState: 'OPEN';
      admittedAt: string;
    };

/**
 * `code` of a join error body: `400 INVALID_REQUEST`, `INVALID_NAME` or
 * `INVALID_REFERENCE`, `404 CODE_NOT_FOUND`; the rest are `409`.
 */
export type JoinErrorCode =
  | 'INVALID_REQUEST'
  /** Blank, under 2 characters or over 200 after trimming. */
  | 'INVALID_NAME'
  /** Not 2–4 letters and 3 digits, such as `WPA-008`. */
  | 'INVALID_REFERENCE'
  | 'CODE_NOT_FOUND'
  | 'CODE_EXPIRED'
  | 'CLASS_ENDED'
  | 'CLASS_FULL'
  | 'BLOCKED';

// Temporary failures are handled separately from a classroom rejection.
// HTTP 429 includes Retry-After in seconds. HTTP 503 means the limiter is unavailable.
export type JoinApiErrorCode =
  JoinErrorCode | 'RATE_LIMITED' | 'ADMISSION_UNAVAILABLE';

/** `200` result of `GET /api/sessions/:id/admission`. */
export interface AdmissionStatusResponse {
  participantId: string;
  admissionState: AdmissionState;
  classState: ClassState;
  requestedAt: string;
  admittedAt: string | null;
}

/**
 * `200` result of `POST /api/sessions/:id/participant-session`. Sets the
 * `student_session` cookie that the student media routes accept.
 */
export interface ParticipantSessionResponse {
  participantId: string;
  classroomSessionId: string;
  expiresAt: string;
}

/**
 * `code` of a status or session error body: `400 INVALID_REQUEST`,
 * `401 CREDENTIAL_REQUIRED` (no pending credential), `404 NOT_FOUND` (this
 * browser never asked to join the class), `409 NOT_ADMITTED` and, for a
 * session only, `409 CLASS_ENDED`.
 */
export type StudentAdmissionErrorCode =
  | 'INVALID_REQUEST'
  | 'CREDENTIAL_REQUIRED'
  | 'NOT_FOUND'
  | 'NOT_ADMITTED'
  | 'CLASS_ENDED';
