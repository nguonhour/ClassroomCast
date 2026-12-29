import type { ClassState } from './admission.js';

// Attendance of one class (D32, T16.25–T16.29): the result of each student on
// the expected roster. Times are ISO 8601.

/** `PENDING` becomes `ABSENT` only when the teacher finalises attendance. */
export type AttendanceStatus = 'PRESENT' | 'LATE' | 'PENDING' | 'ABSENT';

/** What a teacher may correct a result to. */
export type CorrectedAttendanceStatus = Exclude<AttendanceStatus, 'PENDING'>;

/** A teacher's correction, kept beside the automatic result. */
export interface AttendanceCorrection {
  status: CorrectedAttendanceStatus;
  reason: string;
  /** Full name of the teacher who corrected it. */
  correctedBy: string;
  correctedAt: string;
}

/** The attendance of one expected student. */
export interface StudentAttendance {
  rosterEntryId: string;
  name: string;
  studentReference: string | null;
  /** The result that counts: the correction if there is one. */
  status: AttendanceStatus;
  automaticStatus: AttendanceStatus;
  correction: AttendanceCorrection | null;
  /** The matched guest, or `null`. */
  participantId: string | null;
  /** The name the matched guest typed; it can differ from `name`. */
  joinedAs: string | null;
  /** The matched guest's first valid join request, not the approval. */
  firstRequestedAt: string | null;
  /** This student has asked to join and waits for the teacher. */
  waiting: boolean;
}

/** A guest who was let in but matches nobody on the list. Not counted. */
export interface UnmatchedGuest {
  participantId: string;
  displayName: string | null;
  studentReference: string | null;
  requestedAt: string;
}

/**
 * `200` result of `GET /api/sessions/:id/attendance` and
 * `POST /api/sessions/:id/attendance/finalise`. Students are in roster order,
 * unmatched guests oldest request first.
 */
export interface AttendanceResponse {
  classState: ClassState;
  /** `null` until the class starts. */
  openedAt: string | null;
  /** The last moment that counts as Present: 15 minutes after `openedAt`. */
  onTimeUntil: string | null;
  finalisedAt: string | null;
  students: StudentAttendance[];
  unmatched: UnmatchedGuest[];
}

/**
 * `200` result of `GET /api/sessions/:id/attendance/summary` (T21.04). Each
 * student counts once, by the result that applies after any correction.
 */
export interface AttendanceSummary extends Omit<
  AttendanceResponse,
  'students' | 'unmatched'
> {
  /** Students on the expected roster: the sum of the four results. */
  expected: number;
  present: number;
  late: number;
  pending: number;
  absent: number;
  /** Present and Late out of `expected`, rounded; `0` with no roster. */
  attendedPercent: number;
  /** Students whose result the teacher corrected. */
  corrected: number;
  /** Guests who were let in but match nobody on the list. Not counted. */
  unmatched: number;
}

/**
 * Body of `POST /api/sessions/:id/attendance/:entryId/match`. Returns the
 * student's `StudentAttendance`.
 */
export interface MatchAttendanceRequest {
  participantId: string;
}

/**
 * Body of `PUT /api/sessions/:id/attendance/:entryId/correction`. `DELETE` on
 * the same route goes back to the automatic result. Both return the student's
 * `StudentAttendance`.
 */
export interface CorrectAttendanceRequest {
  status: CorrectedAttendanceStatus;
  /** 10–500 characters after trimming. */
  reason: string;
}

/** `code` of an attendance error body. */
export type AttendanceErrorCode =
  /** `400`: a malformed ID, status or reason. */
  | 'INVALID_REQUEST'
  /** `403`: the class belongs to another teacher. */
  | 'ACCESS_DENIED'
  /** `404`: no such class, student on its list, or guest. */
  | 'NOT_FOUND'
  /** `409`: only a guest who was let in can be matched. */
  | 'NOT_ADMITTED'
  /** `409`: the student or the guest already has a match. */
  | 'ALREADY_MATCHED'
  /** `409`: attendance is finalised after the class has ended. */
  | 'CLASS_NOT_ENDED'
  /** `409`: the class was cancelled before it started. */
  | 'CLASS_CANCELLED'
  /** `409`: that is already the student's status. */
  | 'STATUS_UNCHANGED';
