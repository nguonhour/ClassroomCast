# API and event design

**Version:** 0.1 · **Prepared:** 9 November 2026 · **Status:** Proposed review draft; no teacher approval or product test execution claimed.

## 1. Contract status

The following endpoints come from the prior architecture sketch. They are proposed contracts, not implemented APIs. Concrete schemas, authentication mechanism, response codes and versioning require joint backend/frontend review. Host-service restart is an authorized operator procedure, not an implied web endpoint.

## 2. Existing proposed endpoint catalogue

| Action                     | Proposed endpoint                                                                         | Permission / key behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Create class               | POST /api/sessions                                                                        | Teacher; generates unique active join code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| List and view classes      | GET /api/sessions and GET /api/sessions/:id                                               | Teacher’s own classrooms, searched and paged (T21.01, T21.03). Raw join codes are returned at creation and rotation only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Edit class                 | PATCH /api/sessions/:id                                                                   | Owner only, while created or open. Capacity must cover admitted participants. The selected profile may change only before start.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Start class                | POST /api/sessions/:id/start                                                              | Owner with TCH and trusted Origin. Empty body. Returns 200 and the OPEN classroom after checking CREATED state, active scope grant and join code expiry. A selected restriction profile requires an unexpired verified lease for this class, scope, and newest approved version. Starting without a profile requires the scope to have no active lease (T16.96). Sharing starts separately.                                                                                                                                                                                                                                                      |
| End class                  | POST /api/sessions/:id/end                                                                | The owner with TCH closes admission before media shutdown and restoration of that classroom’s policy lease. Confirmed media shutdown sets ENDED. Network state reports restoration separately and an unresolved lease continues to occupy the scope. ENDING can be retried, as can restoration after media has ended.                                                                                                                                                                                                                                                                                                                            |
| Cancel class               | DELETE /api/sessions/:id                                                                  | Owner only, while created, unopened, and without an active broadcast. Returns 204, records ENDED, and releases the scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Load create-form options   | GET /api/scopes and GET /api/policy-profiles                                              | Teacher role. Lists active, unoccupied scopes with an unrevoked grant for the signed-in teacher, and active profiles with an approved version for a granted scope. Classroom selection checks the exact scope.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Replace join code          | POST /api/sessions/:id/join-code/rotate                                                   | Owner only, while the classroom is active. Returns the new code and expiry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Join class                 | POST /api/sessions/join                                                                   | Validates code/admission and rate limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Control broadcast/class    | POST /api/sessions/:id/actions                                                            | Owning teacher; validates state transition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| List and view participants | GET /api/sessions/:id/participants and GET /api/sessions/:id/participants/:pid            | Owning teacher with TCH, searched and paged (T21.02, T21.03). Name, admission and connection state, and request/admit/reject/remove/block/last-seen times, and `mediaAccess` (outcome of the latest remove, block or media revoke, so an unresolved one stays visible until a retry is confirmed), oldest request first. Never returns the browser's identity reference. 403 for another teacher's class; 404 for a participant of another class (T16.01, T16.02).                                                                                                                                                                               |
| Admit/remove participant   | POST /api/sessions/:id/participants/:pid/actions                                          | Owning teacher. `action` is APPROVE, REJECT, REMOVE or BLOCK. REMOVE applies to an admitted student, BLOCK to an admitted, removed or declined one; anything else is 409 NOT_ALLOWED. Optional `operationId` (1–128 characters) replays the earlier result; reuse for another action or participant is 409 OPERATION_ID_REUSED. The state change commits first, then the API asks LiveKit to disconnect the student; `mediaAccess` is ENDED, UNRESOLVED or NONE (no access held). BLOCK asks LiveKit again when an earlier remove, block or media revoke of the student was not confirmed. The block covers one browser in one class (TODO D03). |
| Keep the expected roster   | GET and POST /api/sessions/:id/roster; PATCH and DELETE /api/sessions/:id/roster/:entryId | Owning teacher with TCH, in any class state. A used reference is 409 DUPLICATE_REFERENCE; a repeated name with no reference is 409 NAME_NEEDS_REFERENCE. DELETE returns 204 and keeps the saved row.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Import the expected roster | POST /api/sessions/:id/roster/import                                                      | Owning teacher with TCH. Multipart CSV file up to 200 KB; `mode` is ADD or REPLACE; `dryRun` checks without saving.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Read attendance            | GET /api/sessions/:id/attendance                                                          | Owning teacher with TCH. Every expected student with their result, and guests who match nobody.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Finalise attendance        | POST /api/sessions/:id/attendance/finalise                                                | Owning teacher with TCH, once the class has ENDED. Pending becomes Absent and the roster is locked. Safe to repeat.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Match a guest              | POST /api/sessions/:id/attendance/:entryId/match                                          | Owning teacher with TCH. The guest must have been let in (409 NOT_ADMITTED) and neither side matched already (409 ALREADY_MATCHED).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Correct attendance         | PUT and DELETE /api/sessions/:id/attendance/:entryId/correction                           | Owning teacher with TCH, before or after finalising. PUT needs a status and a reason; DELETE goes back to the automatic result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Read attendance totals     | GET /api/sessions/:id/attendance/summary                                                  | Owning teacher with TCH, in any class state. Expected, present, late, pending and absent (T21.04).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Export attendance          | GET /api/sessions/:id/attendance/export                                                   | Owning teacher with TCH, in any class state. CSV download; optional `timeZone` (T21.05).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Read class summary         | GET /api/sessions/:id/summary                                                             | Owning teacher with TCH, in any class state. Details and outcomes together (T21.06).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Obtain room token          | POST /api/sessions/:id/media-token                                                        | Backend rechecks admission and class/broadcast state; issues short-lived, scoped subscribe credentials to students and publish credentials only to the owning teacher                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Save versioned profile     | POST /api/policy-profiles                                                                 | SYS supplies nonempty `scopeIds` and needs an active grant for every scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Read restriction profiles  | GET /api/policy-profiles and GET /api/policy-profiles/:id                                 | SYS needs grants for all assigned scopes. NET needs a grant for an assigned scope. TCH sees active profiles and approved versions through granted scopes and can filter by `scopeId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Edit or archive profile    | PATCH /api/policy-profiles/:id and POST /api/policy-profiles/:id/archive                  | SYS needs grants for all assigned scopes. Editing creates a version that starts without approvals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Approve a version          | POST /api/policy-profiles/:id/scopes/:scopeId/versions/:versionId/approve                 | NET needs a grant for the active scope. The scope must be assigned to the active profile and the version must belong to that profile. Returns 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Apply profile              | POST /api/scopes/:id/policy-operations                                                    | SYS or NET with an unrevoked grant for the target scope; lease and idempotency required                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Read enforcement           | GET /api/scopes/:id/status                                                                | Authorized operator; desired and observed state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Emergency restore          | POST /api/scopes/:id/restore                                                              | SYS or NET with an unrevoked grant for the target scope; recorded, idempotent operation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Reconcile policy           | POST /api/scopes/:id/reconcile                                                            | SYS or NET with an unrevoked grant for the target scope. A retry may restore network settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Diagnostics                | GET /api/health                                                                           | Public minimal readiness; detailed network status is restricted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

### Classroom lifecycle implementation (T13.17–T13.19)

Each successful create, edit, join-code rotation, start, cancellation, closure start and verified end writes a CONFIRMED audit event in the same transaction as the change. Events identify the acting teacher, classroom and time. They omit join codes and credentials. Action names remain provisional under D27.

The owning teacher moves an OPEN classroom to ENDING before media cleanup. New joins recheck the state under a database lock, even when the initial eligibility check succeeded. Broadcast starts, resumes, new media tokens and stream connections also require an active classroom. Cleanup and closure retries remain available.

An unresolved LiveKit result leaves the class in ENDING and records CLOSE_CLASSROOM_MEDIA with outcome UNRESOLVED. A successful retry records the confirmed media outcome and END_CLASSROOM with the same operation ID, without repeating BEGIN_CLASSROOM_CLOSURE. Cancelling a CREATED classroom records CANCEL_CLASSROOM separately.

### Guest admission controls (T13.50–T13.51)

After origin validation, `POST /api/sessions/join` reserves an attempt in Redis before checking the request fields or classroom code. The default is 30 attempts per source IP in a fixed 60-second window starting at the first attempt. All codes and browser sessions from that IP share the allowance. Adjust `ADMISSION_MAX_ATTEMPTS` and `ADMISSION_WINDOW_SECONDS` in the API environment if a proxy or NAT combines multiple guests under one address.

Excess requests receive HTTP 429 with `RATE_LIMITED` and a `Retry-After` header in seconds. Rejected attempts do not extend the window. An unavailable counter returns HTTP 503 with `ADMISSION_UNAVAILABLE`. Neither response creates a participant. Status polling and session exchange do not consume join attempts.

A pending cookie can retrieve status or exchange a credential only for a classroom where that browser has a matching participant. Missing membership returns HTTP 404. Media requests require the signed classroom ID to match the route and the participant to be admitted in that classroom. A valid session for another class returns HTTP 403.

### Student reconnection (T20.04–T20.06)

A student who lost the connection calls `POST /api/sessions/:id/participant-session` again with the `student_pending` cookie. The join code is not needed, so an expired or rotated code does not stop them. The API checks the class and the student again before it issues a session:

| Situation                               | Answer             |
| --------------------------------------- | ------------------ |
| Still admitted, class not ended         | 200, new session   |
| Waiting, rejected, removed or blocked   | `409 NOT_ADMITTED` |
| Admitted, but the class is ENDING/ENDED | `409 CLASS_ENDED`  |

Both 409 answers also clear the `student_session` cookie. An admitted student keeps their seat while disconnected, including in a full class, and returns to the same participant row. Reconnecting never changes their attendance record or first request time. A browser that lost its cookie is a new student (D03).

### Socket.IO connections (T13.67–T13.69)

Socket.IO shares the API port at `/api/sessions/socket.io`. A reverse proxy must forward WebSocket upgrades on this path. Only the configured `WEB_ORIGIN` is accepted. The path lets browsers send existing HttpOnly staff and guest cookies.

The client selects `staff`, `pending` or `guest` and supplies the classroom ID for either guest mode. The API verifies the staff session, pending request or admitted participant session against the database. It derives identity from verified credentials and emits `session:ready` with the connection kind and applicable classroom ID.

The server rechecks session or membership validity every 30 seconds and disconnects if verification fails. At signed token expiry it emits `session:expired` and closes the connection.

### Socket.IO room authorization (T13.70)

The server assigns application rooms before sending `session:ready`. Clients cannot subscribe by supplying room names, roles or participant IDs.

| Verified connection                 | Application rooms                                                  |
| ----------------------------------- | ------------------------------------------------------------------ |
| Staff with an active TCH assignment | One `teacher:<classroomId>` per owned CREATED or OPEN classroom    |
| Other staff                         | None                                                               |
| Pending guest                       | Only `pending:<classroomId>:<participantId>` for their own request |
| Admitted guest                      | Only `classroom:<classroomId>` for the verified OPEN class         |

Creation, cancellation and end requests refresh the teacher's connected sockets. Periodic checks also reconcile teacher access and disconnect guests whose credentials or membership no longer qualify. Changes outside these requests can take until the next check to appear. A pending guest must exchange credentials and reconnect as admitted to enter the classroom room.

### Admission events (T13.71)

After a successful database change the API sends only `classroomSessionId` and `participantId` to connected recipients. The server rechecks staff access before delivery.

| Socket.IO event       | Trigger                                           | Recipients                                                            |
| --------------------- | ------------------------------------------------- | --------------------------------------------------------------------- |
| `admission:requested` | New or reopened request that remains pending      | Classroom owner                                                       |
| `admission:approved`  | Teacher approval or immediate automatic admission | Classroom owner and the affected guest if already waiting on a socket |
| `admission:rejected`  | Teacher rejection                                 | Classroom owner and the affected waiting guest                        |

Pending retries, already admitted joins and failed decisions emit nothing. An automatic join also returns its outcome in the HTTP response. Notifications are best effort and have no replay. Clients should refetch current state on notification or reconnect. Keep polling as a fallback. T13.72 covers updating the teacher list.

### Guest status updates (T13.73)

The waiting page reads its own admission status when the socket becomes ready and when an approval or rejection arrives for the current class. It ignores older responses if a newer check has started. A confirmed admission triggers the participant session exchange before the guest opens the lesson. A rejection shows the existing outcome screen. The page disconnects the pending socket on exit from the waiting state. Manual checks and three-second polling remain available if a message is missed.

### Expected roster (T16.20–T16.24)

The list holds the students a teacher expects. It is used only for attendance and gives no access to the class (D32). Request and response types are in `packages/shared/src/roster.ts`.

- **Entry:** `name` is required, up to 200 characters. `studentReference` is optional: 2–4 letters, a dash and 3 digits, saved in upper case. An edit keeps the entry's ID.
- **Locked once final:** after attendance is finalised, every change is refused with 409 ATTENDANCE_FINALISED.
- **Remove:** the student leaves the list and frees the reference. The row and any attendance record are kept. The student's join request does not change.
- **CSV columns:** name, then an optional reference. A header row may name them (`name`, `student_ref`) in any order. Commas and semicolons both work as separators.
- **CSV encoding:** the file must be UTF-8. In Excel, save as "CSV UTF-8". Plain "CSV (Comma delimited)" can replace Khmer letters with `?` before the file reaches the API, and the API cannot detect that.
- **Row results:** each row is `NEW`, `ALREADY_LISTED` or `INVALID` with a reason and its line number. Invalid rows are skipped and the rest are imported.
- **`REPLACE`:** also takes off every student the file does not name. It is refused with 400 NO_VALID_ROWS when no row is valid.
- **Other errors:** 400 INVALID_CSV for a file that is not UTF-8 CSV or has no students, and 413 for a file over 200 KB.

Each change writes one audit event in the same transaction: ADD_ROSTER_ENTRY, EDIT_ROSTER_ENTRY, REMOVE_ROSTER_ENTRY or IMPORT_ROSTER. The names are provisional under D27.

### Attendance (T16.25–T16.29)

Each student on the expected roster has one result (D32). Types are in `packages/shared/src/attendance.ts`. The result is updated in the same transaction as the change that affects it: a student is let in, the roster changes, the teacher matches a guest, or attendance is finalised.

**Matching**

- A guest who gave a student reference is matched on it alone. An unknown reference is not retried by name.
- A guest without one is matched on the exact name, ignoring letter case and spacing. A name that two students share is not matched.
- Everyone else who was let in appears in `unmatched` until the teacher matches them. Unmatched guests are not counted.
- If two guests match the same student, the one who asked first counts and the other stays in `unmatched`. A match only the teacher could make is never replaced.
- A match cannot be undone yet; the teacher can correct the result instead.

**Automatic status**

| Status  | When                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------ |
| PRESENT | The matched guest first asked at or before `openedAt` + 15:00, including before the class starts |
| LATE    | They first asked after that                                                                      |
| PENDING | No guest who was let in is matched                                                               |
| ABSENT  | Still PENDING when the teacher finalises                                                         |

A student counts once let in, using the time they first asked. Removing or blocking them later keeps the result.

**Finalising** needs an ENDED class: 409 CLASS_NOT_ENDED before that, and CLASS_CANCELLED for a class that never started. Repeating it returns the same result. Matching and correcting stay possible afterwards.

**Corrections** need a different status (409 STATUS_UNCHANGED) and a reason of 10–500 characters. The automatic result is kept beside the correction. DELETE goes back to it.

`POST /api/sessions/join` accepts an optional `studentReference`, in any letter case and with or without the dash. A malformed one is 400 INVALID_REFERENCE. Asking again without the field keeps the earlier reference; a blank one clears it.

After a committed attendance change, the owning teacher’s authorized staff sockets receive `attendance:changed` with `{ classroomSessionId }`. An attendance screen should refetch its class’s attendance on this notice and on reconnect. Corrections and finalisation can also trigger this notice after the class ends.

Audit events: MATCH_ATTENDANCE, FINALISE_ATTENDANCE, CORRECT_ATTENDANCE and UNDO_ATTENDANCE_CORRECTION, provisional under D27. Each new correction event stores the roster entry ID, previous and new effective statuses, and the submitted reason. Undo records the return to the automatic status and preserves the reason for the correction being removed. Earlier events have no correction details.

### Search and pages (T21.01–T21.03)

`GET /api/sessions` and `GET /api/sessions/:id/participants` return one page at a time. A search never reaches past what the caller may already list: a teacher's own classes, or the participants of one class they own.

| List         | Response                              | Order                | Filters                                                     |
| ------------ | ------------------------------------- | -------------------- | ----------------------------------------------------------- |
| Classes      | `{ sessions, total, nextCursor }`     | Newest first         | `q` (part of the title), `state`, `scopeId`                 |
| Participants | `{ participants, total, nextCursor }` | Oldest request first | `q` (part of the name), `admissionState`, `connectionState` |

- **Page:** `limit` is 1–100, 50 by default. Pass `nextCursor` as `cursor`, with the same filters, for the next page. It is `null` on the last page.
- **Total:** `total` counts the matches on every page together.
- **Search:** `q` ignores letter case and spaces at either end. A blank `q` finds everything. `%` and `_` are ordinary characters. Filters combine.
- **Errors:** a malformed or unknown parameter is 400.
- **Changes between pages:** a participant who leaves the filter does not hide the next one. A guest who asks to join again moves to the end and can appear on two pages, so a client that joins pages should keep one row per ID.

`GET /api/sessions` returned a plain array before T21.03. The web client loads every page of both lists, so its screens still show everything.

### Attendance and class reports (T21.04–T21.06)

Only the owning teacher can read these reports. None of them changes data or finalises attendance.

**Totals.** Each expected student counts once, by the result that applies after any correction. `expected` is the sum of `present`, `late`, `pending` and `absent`. `attendedPercent` is Present and Late out of `expected`, rounded, and 0 with no expected students. `unmatched` counts guests who match nobody on the list; they are in no other total. Results can still change while `finalisedAt` is `null`.

**CSV export**

- The columns are those of the attendance report (UI23): number, student, reference, first valid request, status and corrected. Students are in roster order. Unmatched guests and correction reasons are left out.
- `timeZone` takes an IANA name such as `Asia/Phnom_Penh`; the browser knows its own. The default is UTC. The column heading names the zone used. An unknown zone is 400 INVALID_REQUEST.
- The file is named `attendance-<class title>-<date>.csv`. The name ends in `-provisional` until attendance is finalised.
- The file is UTF-8 with a byte order mark, so Excel shows Khmer names correctly.
- A name that a spreadsheet would run as a formula gets a leading apostrophe.

**Class summary.** Returns the classroom record without its participant list, plus the teacher's name, the profile version, guests counted by admission state, and the attendance totals. Class, sharing and network results stay separate: a class can be ENDED while `networkState` is RESTORE_FAILED. The timeline on UI19 is not included. Another teacher's class is 404, as for the other classroom routes; the attendance routes return 403. Types are in `packages/shared/src/classroom.ts`.

## 3. Shared request and response semantics

| Contract concern  | Proposed requirement                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity          | Derive authenticated requester on server; do not trust a client-supplied role                                                                                                         |
| Resource scope    | Check class ownership/admission or explicit network scope on each request                                                                                                             |
| Mutating intent   | Include stable operation ID and relevant class/participant/profile/publication identifiers                                                                                            |
| Concurrency       | Validate expected current state/version before mutation; return stale/conflict result truthfully                                                                                      |
| Idempotency       | Same identity/intent returns previous result or resumes unfinished steps; mismatch denied                                                                                             |
| Async results     | Return operation reference and pending state; later report actual result and evidence timestamp                                                                                       |
| Errors            | Distinguish denied, invalid input, full, closed, stale, service unavailable and unresolved; no secrets                                                                                |
| Media credentials | Short-lived SFU credentials; no persistent media-grant row. Backend must immediately request and verify SFU revocation on removal/block/class end and prevent future issuance/renewal |
| Events            | Backend-authoritative admission, participant, publication, closure and policy-status updates                                                                                          |

Event names and payloads are **Pending Decision**, not newly promised API features. SFU event authenticity must be checked using the selected service's documented mechanism. A notification is not proof of media revocation; backend evidence determines the state.

## 4. Example interaction contract

F08 approval: authorize requester → verify pending admission → atomically validate class/code/block/capacity → allocate seat → persist result → notify student → backend rechecks current admission and classroom/broadcast state before issuing a short-lived subscriber credential. A stale or denied action allocates no seat. Removal/block or class end requests immediate SFU revocation, verifies the result, and records unresolved/recoverable status on failure. F07 Stop: bind current publication → authorize and check closure/version → request termination → verify actual result → record stopped or unresolved; student admission remains unchanged.

Staff login, profile, and refresh responses include `accessExpiresAt`, `sessionExpiresAt`, and `serverTime`; token values remain in protected cookies. The web client proactively renews about 60 seconds before access expiry while active, checks expiry before protected requests, and reactively renews only after `401 SESSION_EXPIRED`. `POST /api/auth/refresh` returns 200 with the new expiry metadata and replaces both cookies. Each access JWT lasts up to 15 minutes within the original eight-hour session. The API stores only refresh-token hashes, rotates them atomically, and revokes the affected session on reuse. The web client shares a pending renewal among concurrent requests, serializes refresh across same-origin tabs with Web Locks, and retries an eligible protected request at most once.

The implemented session-management endpoints are `GET /api/auth/sessions` and `DELETE /api/auth/sessions/{sessionId}`. Listing is scoped to the authenticated account and marks the session identified by the verified access JWT. The response includes creation time, throttled approximate `lastUsedAt`, absolute expiry, status, and a non-secret identifier required for revocation; it does not include credentials or device fingerprints. Revocation is limited to another session owned by the same account, rejects the current session, checks ownership inside the database transaction, and revokes all refresh-token generations. The mutation requires the configured trusted Origin.

Session status is derived from revocation and expiry state. Terminal session rows and token hashes are retained for 90 days after the later of expiry and revocation, then deleted in bounded batches; active rows are never eligible for cleanup. The implementation uses the existing session columns and adds only an expiry/revocation cleanup index. Teacher reauthentication creates a new eight-hour session and returns to the previous authorized classroom route; classroom ownership, account state, role, and lifecycle are checked by the existing APIs. Staff-session expiry alone does not close a classroom or terminate a media room.

## 5. Review checklist

For every endpoint agree input schema, response/error schema, caller permission, resource check, state transition, idempotency/concurrency rule, audit fields, failure path and test references. Use TC-AUTH, TC-ADM01–07 and source-specific TC IDs before freezing the contract.

### Staff account list (T16.100)

`GET /api/admin/staff` requires an active SYS account. It returns every staff account, ordered by full name, with `id`, `username`, `fullName`, `email`, `accountStatus` (`ACTIVE` or `DISABLED`) and `roles`. `username` and `email` can be `null`. `roles` holds unrevoked assignments of active roles. Credentials are never returned. The list is not paginated, and it does not yet include network scopes or the last sign-in time.

### Staff account editing (T16.101)

`PATCH /api/admin/staff/:id` requires an active SYS account and trusted Origin. It accepts `fullName`, `email`, or both; a `null` email removes it. Username, password, roles and status cannot be edited here, and any other field is 400 INVALID_REQUEST. It returns 200 with the account as the list shows it, 404 STAFF_NOT_FOUND for an unknown ID and 409 STAFF_IDENTITY_EXISTS for an email already in use. A change writes an EDIT_STAFF audit event with the account ID as its operation ID; it does not record the old or new values. A request that changes nothing writes no event.

### Disabling a staff account (T16.102)

`POST /api/admin/staff/:id/disable` requires an active SYS account and trusted Origin, with no body. It sets the account to DISABLED, revokes all its sessions and refresh tokens, closes its live connections and returns 200 with the account. Disabling your own account is 409 CANNOT_DISABLE_SELF; an unknown ID is 404 STAFF_NOT_FOUND. Repeating it changes nothing and writes no second DISABLE_STAFF audit event. There is no endpoint to enable an account again. Disabling does not end the person's classes or stop a share already running, and only the owner can end a class.

### Staff role assignment (T16.103)

`PUT /api/admin/staff/:id/roles` requires an active SYS account and trusted Origin. The body is `{ roles }`: the TCH and NET roles the account should hold, which may be empty. SYS is never granted or removed here, so SYS cannot be lost or gained through this API (D14 pending). Removed roles are revoked and kept as history; added roles are new assignments. It returns 200 with the account, 400 INVALID_REQUEST for any other role, 404 STAFF_NOT_FOUND and 409 STAFF_ROLE_UNAVAILABLE for an inactive role. A change writes one CHANGE_STAFF_ROLES audit event, and `user_roles` records which roles changed, by whom and when. NET membership does not grant network scope access.

### Audit writing (T16.105)

All audit events are written by `recordAudit` in `apps/api/src/modules/audit/audit.service.ts`, inside the transaction that makes the change. Action and outcome names are typed there and remain provisional (D27). A record holds the actor, action, outcome, time and the related classroom, scope or operation; only attendance corrections carry extra details. Sign-in, sign-out and session revocation go to the security log, not to audit events. Retention is undecided (D13).

### Audit list (T16.106)

`GET /api/audit-logs` returns audit records newest first. SYS sees every record; TCH sees records of their own classes; NET sees records of scopes with an unrevoked grant to them. Several roles combine. `correctionDetails` is returned only to the teacher of that class. `limit` is 1 to 100 (default 50) and `cursor` takes the previous response's `nextCursor`, which is `null` on the last page. There is no search, filter or export yet. It returns 401 when signed out, 403 without SYS, TCH or NET, and 400 for any other query parameter.

### Application settings (T16.107)

`GET /api/settings` and `PATCH /api/settings` require an active SYS account; PATCH also needs a trusted Origin. The settings are `defaultCapacity` (1–150), `defaultAdmissionMode` (`AUTO` or `MANUAL`) and `askStudentReference` (D33). PATCH takes one or more of them and returns 200 with all three, `updatedAt` and `updatedBy`. Any other field or value is 400 INVALID_REQUEST. A change writes an UPDATE_SETTINGS audit event without the values; an unchanged request writes none. Class creation and the join form do not use these defaults yet.

### Staff account creation (T16.99)

`POST /api/admin/staff` requires an active SYS account and trusted Origin. Supply
`username`, `fullName`, `password` (12–128 characters), and a nonempty
`roles` array containing TCH, NET, or both. `email` is optional. Usernames are
stored with their supplied case and follow the exact-match login contract.
The endpoint returns 201 with account details and roles. Duplicate usernames
or emails return 409. Credentials are absent from the response and audit event.

Account, role assignments, and the CREATE_STAFF audit event are written together.
The audit operation ID is the created account ID. NET membership does not grant
network scope access. SYS provisioning remains subject to the privileged role
assignment process in D14.
