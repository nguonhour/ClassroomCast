// Expected roster of one class (D32, T16.20–T16.24): the students a teacher
// expects, used only for attendance. It gives no access to the class.

/** How an entry was added. */
export type RosterEntrySource = 'MANUAL' | 'CSV';

/** One expected student. Times are ISO 8601. */
export interface RosterEntry {
  /** Stays the same when the entry is edited. */
  rosterEntryId: string;
  name: string;
  /** Upper case, 2–4 letters, a dash and 3 digits, such as `WPA-051`. */
  studentReference: string | null;
  source: RosterEntrySource;
  createdAt: string;
  updatedAt: string;
}

/** `200` result of `GET /api/sessions/:id/roster`, oldest entry first. */
export interface RosterListResponse {
  entries: RosterEntry[];
}

/** Body of `POST /api/sessions/:id/roster`. */
export interface AddRosterEntryRequest {
  name: string;
  /** Any letter case. Blank or `null` means none. */
  studentReference?: string | null;
}

/**
 * Body of `PATCH /api/sessions/:id/roster/:entryId`: at least one field.
 * A blank or `null` reference clears it.
 */
export interface EditRosterEntryRequest {
  name?: string;
  studentReference?: string | null;
}

/**
 * `ADD` keeps the current list and adds the new students. `REPLACE` also
 * takes off every student the file does not name.
 */
export type RosterImportMode = 'ADD' | 'REPLACE';

/** Why a CSV row cannot be imported. */
export type RosterImportRowError =
  | 'NAME_REQUIRED'
  /** Over 200 characters, or contains a line break or control character. */
  | 'INVALID_NAME'
  | 'INVALID_REFERENCE'
  /** An earlier row has this reference, or this name when it has none. */
  | 'REPEATED_IN_FILE';

/** One CSV row that is not empty. `line` is its line in the file, from 1. */
export type RosterImportRow = {
  line: number;
  name: string;
  studentReference: string | null;
} & (
  | { result: 'NEW' | 'ALREADY_LISTED'; error: null }
  | { result: 'INVALID'; error: RosterImportRowError }
);

/**
 * `200` result of `POST /api/sessions/:id/roster/import` (multipart form:
 * `file`, `mode` and optional `dryRun`). Invalid rows are skipped and the
 * rest are imported. With `dryRun=true` nothing is saved and the counts say
 * what an import would do.
 */
export interface RosterImportResponse {
  dryRun: boolean;
  added: number;
  alreadyListed: number;
  invalid: number;
  /** Students taken off the list; always 0 for `ADD`. */
  removed: number;
  rows: RosterImportRow[];
}

/** `code` of a roster error body. A file over 200 KB is a plain `413`. */
export type RosterErrorCode =
  /** `400`: a malformed ID, field, mode or missing file. */
  | 'INVALID_REQUEST'
  /** `400`: not a UTF-8 CSV file, or it has no rows. */
  | 'INVALID_CSV'
  /** `400`: `REPLACE` with no valid row would only empty the list. */
  | 'NO_VALID_ROWS'
  /** `403`: the class belongs to another teacher. */
  | 'ACCESS_DENIED'
  /** `404`: no such class, or no such student on its list. */
  | 'NOT_FOUND'
  /** `409`: another student on the list has this reference. */
  | 'DUPLICATE_REFERENCE'
  /** `409`: this name is on the list; add a reference to tell them apart. */
  | 'NAME_NEEDS_REFERENCE'
  /** `409`: the list is locked once attendance is finalised. */
  | 'ATTENDANCE_FINALISED';
