/** A teacher's decision on a waiting student. */
export type ParticipantAction = 'APPROVE' | 'REJECT';

/** Body of `POST /api/sessions/:id/participants/:pid/actions`. */
export interface ParticipantActionRequest {
  action: ParticipantAction;
}

/** `200` result: the student's new admission state. Times are ISO 8601. */
export type ParticipantActionResponse =
  | { participantId: string; admissionState: 'ADMITTED'; admittedAt: string }
  | { participantId: string; admissionState: 'REJECTED'; rejectedAt: string };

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
  | 'BLOCKED';
