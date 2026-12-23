# Participant management API — design

Date: 17 December 2026 · Sprint 02 · Tasks T16.01–T16.05 (Sengleang)
Status: Approved by the task owner on 17 December 2026 (approach A).

## Intent

Give the teacher's participant screen (UI08, Sengkea T16.09) and the removed/blocked
guest screens (Nguonhour T16.14/T16.15) a real API: list participants, read one, remove
one, block one, and keep a blocked browser out of that class.

## Goals

- `GET /api/sessions/:id/participants` — owning teacher; every participant in the class,
  ordered by `requestedAt`.
- `GET /api/sessions/:id/participants/:pid` — owning teacher; one participant.
- `REMOVE` and `BLOCK` as new actions on the existing
  `POST /api/sessions/:id/participants/:pid/actions` route (API design §2 "Admit/remove
  participant").
- Remove/block persist the state change, then immediately ask LiveKit to disconnect the
  student and report whether video access ended (D23, BR08).
- Prove the class-scoped block holds on join, approval, session exchange, media token and
  realtime reconnect (T16.05).

## Non-goals

- Unblock (shown on UI08, not a Sprint 02 task).
- Realtime participant events (Nguonhour T16.16) and guest screens.
- Retry/recovery of an unresolved revocation and independent stream verification
  (Dyhengmesa T16.06–T16.08 build on this).
- Attendance columns on UI08 (CR-01 not approved).

## Anti-goals

- Reporting "access ended" when LiveKit did not confirm it.
- Exposing `identityReference` or any credential to the teacher.
- Deciding D03 (block identity/duration) in code.

## Constraints

- Owner-only, staff `TCH` role, trusted Origin (`RequireStaffRole('TCH')`).
- No schema change: `Participant` already has `REMOVED`/`BLOCKED`, `removedAt`,
  `blockedAt`; `ClassOperation` and `AuditEvent` exist.
- Lifecycle preservation (D24): never delete participant rows.
- Shared contracts live in `packages/shared`.

## Approaches

- **A. Remove/block call LiveKit now (chosen).** State change, `ClassOperation` and audit
  event commit together under the class-row lock; then `LiveKitRoomService.revokeParticipant`
  runs outside the transaction; the operation is completed as `CONFIRMED` or `UNRESOLVED`.
  Chosen because D23 forbids reporting removal without requesting revocation. Dyhengmesa's
  T16.06–T16.08 harden verification and retries on top of this.
- **B. Database only; LiveKit added in T16.06.** Cleaner task split, but a removed student
  keeps watching until their media token expires. Rejected.

## Design

### Read

Response item (`ParticipantSummary`): `participantId`, `displayName`, `admissionState`,
`connectionState`, `requestedAt`, `admittedAt`, `rejectedAt`, `removedAt`, `blockedAt`,
`lastSeenAt` (ISO strings or `null`). List returns `{ participants: ParticipantSummary[] }`.
No server filters: a class has at most 150 participants and UI08 filters client-side.
Errors: `400 INVALID_REQUEST` (bad UUID), `401`, `403 ACCESS_DENIED` (other teacher),
`404 NOT_FOUND` (class, or participant not in this class).

### Remove / block

Body: `{ action: 'REMOVE' | 'BLOCK', operationId?: string }`. `operationId` is optional;
the server generates one when absent. A repeated `operationId` for the same action and
participant returns the earlier result; for a different action it is `409`.

Allowed transitions (from UI08):

| Action | From                              | To        | Timestamp   |
| ------ | --------------------------------- | --------- | ----------- |
| REMOVE | `ADMITTED`                        | `REMOVED` | `removedAt` |
| BLOCK  | `ADMITTED`, `REMOVED`, `REJECTED` | `BLOCKED` | `blockedAt` |

Anything else is `409 NOT_ALLOWED` (new code). Class must be `CREATED` or `OPEN`
(`409 CLASS_NOT_OPEN` otherwise).

Steps:

1. Transaction with `SELECT … FOR UPDATE` on the class row: check owner, state,
   participant; update admission state + timestamp; create `ClassOperation`
   (`REMOVE_PARTICIPANT` / `BLOCK_PARTICIPANT`, `progressState: IN_PROGRESS`,
   `resultState: PENDING`, `participantId` set); audit event with outcome `REQUESTED`.
2. Only when the participant was `ADMITTED`: `revokeParticipant` for identity
   `student:<participantId>` in the room of the active broadcast, or
   `classroom-<id>` when there is none (same naming as media closure).
3. Second transaction: complete the operation `COMPLETED/CONFIRMED` with `verifiedAt`, or
   `FAILED/UNRESOLVED`; set `connectionState: DISCONNECTED`, `lastSeenAt` when confirmed;
   audit event with the final outcome.

Response: `{ participantId, admissionState, removedAt | blockedAt, mediaAccess:
'ENDED' | 'UNRESOLVED' | 'NONE', operationId }`. `NONE` when the student held no access
(blocking a removed or declined student).

### Block enforcement (T16.05)

Already enforced by `JoinEligibilityService`, `PendingRequestService`,
`SeatAllocationService`, `StudentAdmissionService.exchange`, `AdmittedParticipantGuard`,
`MediaTokenService` and `RealtimeServer.authenticate`. This work adds tests proving each
refuses a `BLOCKED` (and, where relevant, `REMOVED`) participant of the same class only.

## Assumptions and open items

- **TODO(D03):** a block reaches only the browser holding the same classroom-scoped
  reference. Clearing browser data or another device makes a new request (UI08 copy says
  so). Recorded in the sprint review section.
- **TODO(D27):** action names `REMOVE_PARTICIPANT`/`BLOCK_PARTICIPANT` and progress/result
  values follow the existing candidate vocabulary.
- An already-open guest socket is closed by the existing realtime recheck within about
  30 seconds, and reconnecting is refused. Closing it immediately belongs with T16.16.
  (Corrected 18 December 2026; the first version said it stayed open until reconnect.)

## Left to the builder

File placement within `modules/participants` vs `modules/admission`, test fixtures, and
OpenAPI annotation detail.
