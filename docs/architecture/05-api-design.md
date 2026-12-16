# API and event design

**Version:** 0.1 · **Prepared:** 9 November 2026 · **Status:** Proposed review draft; no teacher approval or product test execution claimed.

## 1. Contract status

The following endpoints come from the prior architecture sketch. They are proposed contracts, not implemented APIs. Concrete schemas, authentication mechanism, response codes and versioning require joint backend/frontend review. Host-service restart is an authorized operator procedure, not an implied web endpoint.

## 2. Existing proposed endpoint catalogue

| Action                   | Proposed endpoint                                | Permission / key behavior                                                                                                                                                        |
| ------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create class             | POST /api/sessions                               | Teacher; generates unique active join code                                                                                                                                       |
| List and view classes    | GET /api/sessions and GET /api/sessions/:id      | Teacher’s own classrooms. Raw join codes are returned at creation and rotation only.                                                                                             |
| Edit class               | PATCH /api/sessions/:id                          | Owner only, while created or open. Capacity must cover admitted participants. The selected profile may change only before start.                                                 |
| Start class | POST /api/sessions/:id/start | Owner with TCH and trusted Origin. Empty body. Returns 200 and the OPEN classroom after checking CREATED state, active scope grant and join code expiry. A selected restriction profile blocks opening until enforcement verification is available (T16.96). Sharing starts separately. |
| End class | POST /api/sessions/:id/end | Same authorization and empty body. Returns 200 with the classroom. OPEN becomes ENDING before media cleanup. Retry ENDING with the same endpoint. Only verified closure returns ENDED and releases the scope. Both routes return 404 for an unavailable classroom and 409 for invalid transitions. |
| Cancel class             | DELETE /api/sessions/:id                         | Owner only, while created, unopened, and without an active broadcast. Returns 204, records ENDED, and releases the scope.                                                        |
| Load create-form options | GET /api/scopes and GET /api/policy-profiles     | Teacher role. Lists active, unoccupied scopes with an unrevoked grant for the signed-in teacher, and active profiles with versions. Start-time policy approval remains separate. |
| Replace join code        | POST /api/sessions/:id/join-code/rotate          | Owner only, while the classroom is active. Returns the new code and expiry.                                                                                                      |
| Join class               | POST /api/sessions/join                          | Validates code/admission and rate limits                                                                                                                                         |
| Control broadcast/class  | POST /api/sessions/:id/actions                   | Owning teacher; validates state transition                                                                                                                                       |
| Admit/remove participant | POST /api/sessions/:id/participants/:pid/actions | Owning teacher; updates media access                                                                                                                                             |
| Obtain room token        | POST /api/sessions/:id/media-token               | Backend rechecks admission and class/broadcast state; issues short-lived, scoped subscribe credentials to students and publish credentials only to the owning teacher            |
| Save versioned profile   | POST /api/policy-profiles                        | Administrator; validates rules and exceptions                                                                                                                                    |
| Apply profile            | POST /api/scopes/:id/policy-operations           | Administrator; lease/idempotency required                                                                                                                                        |
| Read enforcement         | GET /api/scopes/:id/status                       | Authorized operator; desired and observed state                                                                                                                                  |
| Emergency restore        | POST /api/scopes/:id/restore                     | Administrator; recorded, idempotent operation                                                                                                                                    |
| Diagnostics              | GET /api/health                                  | Public minimal readiness; detailed network status is restricted                                                                                                                  |

### Classroom lifecycle implementation (T13.17–T13.19)

Each successful create, edit, join-code rotation, start, cancellation, closure start and verified end writes a CONFIRMED audit event in the same transaction as the change. Events identify the acting teacher, classroom and time. They omit join codes and credentials. Action names remain provisional under D27.

The owning teacher moves an OPEN classroom to ENDING before media cleanup. New joins recheck the state under a database lock, even when the initial eligibility check succeeded. Broadcast starts, resumes, new media tokens and stream connections also require an active classroom. Cleanup and closure retries remain available.

An unresolved LiveKit result leaves the class in ENDING and records CLOSE_CLASSROOM_MEDIA with outcome UNRESOLVED. A successful retry records the confirmed media outcome and END_CLASSROOM with the same operation ID, without repeating BEGIN_CLASSROOM_CLOSURE. Cancelling a CREATED classroom records CANCEL_CLASSROOM separately.

### Guest admission controls (T13.50–T13.51)

After origin validation, `POST /api/sessions/join` reserves an attempt in Redis before checking the request fields or classroom code. The default is 30 attempts per source IP in a fixed 60-second window starting at the first attempt. All codes and browser sessions from that IP share the allowance. Adjust `ADMISSION_MAX_ATTEMPTS` and `ADMISSION_WINDOW_SECONDS` in the API environment if a proxy or NAT combines multiple guests under one address.

Excess requests receive HTTP 429 with `RATE_LIMITED` and a `Retry-After` header in seconds. Rejected attempts do not extend the window. An unavailable counter returns HTTP 503 with `ADMISSION_UNAVAILABLE`. Neither response creates a participant. Status polling and session exchange do not consume join attempts.

A pending cookie can retrieve status or exchange a credential only for a classroom where that browser has a matching participant. Missing membership returns HTTP 404. Media requests require the signed classroom ID to match the route and the participant to be admitted in that classroom. A valid session for another class returns HTTP 403.

### Socket.IO connections (T13.67–T13.69)

Socket.IO shares the API port at `/api/sessions/socket.io`. A reverse proxy must forward WebSocket upgrades on this path. Only the configured `WEB_ORIGIN` is accepted. The path lets browsers send existing HttpOnly staff and guest cookies.

The client selects `staff`, `pending` or `guest` and supplies the classroom ID for either guest mode. The API verifies the staff session, pending request or admitted participant session against the database. It derives identity from verified credentials and emits `session:ready` with the connection kind and applicable classroom ID.

The server rechecks session or membership validity every 30 seconds and disconnects if verification fails. At signed token expiry it emits `session:expired` and closes the connection.

### Socket.IO room authorization (T13.70)

The server assigns application rooms before sending `session:ready`. Clients cannot subscribe by supplying room names, roles or participant IDs.

| Verified connection | Application rooms |
| --- | --- |
| Staff with an active TCH assignment | One `teacher:<classroomId>` per owned CREATED or OPEN classroom |
| Other staff | None |
| Pending guest | Only `pending:<classroomId>:<participantId>` for their own request |
| Admitted guest | Only `classroom:<classroomId>` for the verified OPEN class |

Creation, cancellation and end requests refresh the teacher's connected sockets. Periodic checks also reconcile teacher access and disconnect guests whose credentials or membership no longer qualify. Changes outside these requests can take until the next check to appear. A pending guest must exchange credentials and reconnect as admitted to enter the classroom room.

### Admission events (T13.71)

After a successful database change the API sends only `classroomSessionId` and `participantId` to connected recipients. The server rechecks staff access before delivery.

| Socket.IO event | Trigger | Recipients |
| --- | --- | --- |
| `admission:requested` | New or reopened request that remains pending | Classroom owner |
| `admission:approved` | Teacher approval or immediate automatic admission | Classroom owner and the affected guest if already waiting on a socket |
| `admission:rejected` | Teacher rejection | Classroom owner and the affected waiting guest |

Pending retries, already admitted joins and failed decisions emit nothing. An automatic join also returns its outcome in the HTTP response. Notifications are best effort and have no replay. Clients should refetch current state on notification or reconnect. Keep polling as a fallback. T13.72 covers updating the teacher list.

### Guest status updates (T13.73)

The waiting page reads its own admission status when the socket becomes ready and when an approval or rejection arrives for the current class. It ignores older responses if a newer check has started. A confirmed admission triggers the participant session exchange before the guest opens the lesson. A rejection shows the existing outcome screen. The page disconnects the pending socket on exit from the waiting state. Manual checks and three-second polling remain available if a message is missed.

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
