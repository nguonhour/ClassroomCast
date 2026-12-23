# Participant Management API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Teacher APIs to list, read, remove and block participants, with LiveKit revocation, and proof that a class-scoped block holds (T16.01–T16.05).

**Architecture:** Two new services in the Admission module: `ParticipantDirectoryService` (reads) and `ParticipantRemovalService` (REMOVE/BLOCK). Reads get a new controller. REMOVE/BLOCK extend the existing `ParticipantActionController`. Removal commits state, operation and audit under the class-row lock, then calls `LiveKitRoomService.revokeParticipant` outside the transaction and records the outcome.

**Tech Stack:** NestJS 11, Prisma (PostgreSQL), Jest + ts-jest, supertest e2e, `livekit-server-sdk` via the existing adapter.

**Spec:** `docs/superpowers/specs/2026-12-17-participant-management-design.md`

## Global Constraints

- Owner-only: `@RequireStaffRole('TCH')`, and `classroom.teacherId === request.user.id`; otherwise `403 { code: 'ACCESS_DENIED' }`.
- Error bodies are `{ code }`, with codes from `packages/shared/src/admission.ts`.
- No schema change and no migration. Never delete `Participant` rows (D24).
- Never return `identityReference` or any credential.
- LiveKit student identity is `student:<participantId>`. The room is the active broadcast's `sfuRoomReference`, trimmed, else `classroom-<classroomSessionId>`.
- `operationId`: optional, string, 1–128 characters after trim. Generate `randomUUID()` when absent.
- Mark the block-identity limit `TODO(D03)` and the action/outcome vocabulary `TODO(D27)`. Decide neither.
- Prettier: single quotes, trailing commas. Strict TS. pnpm only.
- e2e tests need `docker compose … up -d` and applied migrations. They override `LiveKitRoomService` and never call a real LiveKit.

## Review Focus

1. A double-clicked Remove sends two requests. The first wins under the lock. The second gets `409 NOT_ALLOWED`, and LiveKit is called once. (Task 2 test)
2. LiveKit is unreachable. The student stays `REMOVED`/`BLOCKED`, `mediaAccess` is `UNRESOLVED`, and the operation is `FAILED/UNRESOLVED`. (Task 2 test)
3. A participant ID from another class returns `404 NOT_FOUND`, never data or a 403 that leaks existence. (Tasks 1 and 3 tests)
4. The same `operationId` sent again returns the earlier result without a second LiveKit call. The same `operationId` for a different action or participant returns `409 OPERATION_ID_REUSED`. (Task 2 test)
5. A block in class A does not stop the same browser from joining class B. (Task 4 test)

---

### Task 1: Participant list and detail API (T16.01, T16.02)

**Files:**

- Modify: `packages/shared/src/admission.ts`
- Create: `apps/api/src/modules/admission/participant-directory.service.ts`
- Create: `apps/api/src/modules/admission/participant-directory.service.spec.ts`
- Create: `apps/api/src/modules/admission/participant-directory.controller.ts`
- Modify: `apps/api/src/modules/admission/admission.module.ts` (register controller and service)
- Create: `apps/api/test/jest/admission/participant-directory.e2e-spec.ts`

**Interfaces:**

- Produces (shared):
  ```ts
  export type ConnectionState = 'CONNECTED' | 'DISCONNECTED';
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
  }
  export interface ParticipantListResponse {
    participants: ParticipantSummary[];
  }
  export type ParticipantReadErrorCode =
    'INVALID_REQUEST' | 'ACCESS_DENIED' | 'NOT_FOUND';
  ```
- Produces (api): `ParticipantDirectoryService.list({ teacherId, classroomSessionId }): Promise<{ status: 'ok'; participants: ParticipantSummary[] } | { status: 'not_found' } | { status: 'not_owner' }>` and `.get({ teacherId, classroomSessionId, participantId }): Promise<{ status: 'ok'; participant: ParticipantSummary } | { status: 'not_found' } | { status: 'not_owner' }>`.
- Routes: `GET /api/sessions/:id/participants` and `GET /api/sessions/:id/participants/:pid`. Both use `@RequireStaffRole('TCH')`, `ParseUUIDPipe`, which maps to `400 INVALID_REQUEST`, and `@ApiTags('Participants')`.

- [ ] **Step 1: Write failing unit tests** in `participant-directory.service.spec.ts`, with Prisma mocked as in `media-closure.service.spec.ts`:
  - `list returns not_found when the class does not exist`
  - `list returns not_owner for another teacher's class` (no participant query is made)
  - `list maps rows to ParticipantSummary ordered by requestedAt`: asserts `findMany` was called with `orderBy: { requestedAt: 'asc' }` and a `select` without `identityReference`, and that Dates become ISO strings and nulls stay `null`
  - `get returns not_found for a participant of another class`: `findFirst` `where` includes both `id` and `classroomSessionId`
- [ ] **Step 2: Run** `pnpm --filter @classroomcast/api test -- participant-directory.service`. Expected: FAIL (module not found).
- [ ] **Step 3: Add the shared types, then implement the service.** One `select` constant is shared by `list` and `get`, plus one `toSummary(row)` mapper.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Implement the controller and register it.** Map `not_found` to `NotFoundException({ code: 'NOT_FOUND' })` and `not_owner` to `ForbiddenException({ code: 'ACCESS_DENIED' })`. Add OpenAPI decorators like `participant-action.controller.ts`.
- [ ] **Step 6: Write the e2e spec**, reusing the `signIn`/`createClassroom`/`createParticipant` helpers pattern from `participant-action.e2e-spec.ts`:
  - `401 without a staff cookie`
  - `403 ACCESS_DENIED for another teacher`
  - `400 INVALID_REQUEST for a non-UUID id`
  - `lists every participant of the class, oldest request first, without identityReference`: creates 3 participants with different `requestedAt` and states, and asserts order, states and `body.participants[0]` keys exactly equal the `ParticipantSummary` keys
  - `detail returns 404 for a participant of another class`
- [ ] **Step 7: Run** `pnpm --filter @classroomcast/api test:e2e -- participant-directory`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(api): add participant list and detail endpoints (T16.01, T16.02)`

---

### Task 2: ParticipantRemovalService (T16.03, T16.04 core)

**Files:**

- Modify: `packages/shared/src/admission.ts`
- Create: `apps/api/src/modules/admission/participant-removal.service.ts`
- Create: `apps/api/src/modules/admission/participant-removal.service.spec.ts`
- Modify: `apps/api/src/modules/admission/admission.module.ts` (import `LiveKitModule`, provide the service)

**Interfaces:**

- Produces (shared). Extend the existing types:
  ```ts
  export type ParticipantAction = 'APPROVE' | 'REJECT' | 'REMOVE' | 'BLOCK';
  export interface ParticipantActionRequest {
    action: ParticipantAction;
    operationId?: string;
  }
  export type MediaAccessResult = 'ENDED' | 'UNRESOLVED' | 'NONE';
  // ParticipantActionResponse gains:
  // | { participantId; admissionState: 'REMOVED'; removedAt: string; mediaAccess: MediaAccessResult; operationId: string }
  // | { participantId; admissionState: 'BLOCKED'; blockedAt: string; mediaAccess: MediaAccessResult; operationId: string }
  // ParticipantActionErrorCode gains 'NOT_ALLOWED' | 'OPERATION_ID_REUSED'
  ```
- Produces (api):
  ```ts
  type RemovalAction = 'REMOVE' | 'BLOCK';
  type RemovalResult =
    | {
        status: 'done';
        admissionState: 'REMOVED' | 'BLOCKED';
        at: Date;
        mediaAccess: MediaAccessResult;
        operationId: string;
      }
    | {
        status:
          | 'not_found'
          | 'not_owner'
          | 'class_not_open'
          | 'not_allowed'
          | 'operation_id_reused';
      };
  ParticipantRemovalService.apply(params: {
    teacherId: string;
    classroomSessionId: string;
    participantId: string;
    action: RemovalAction;
    operationId: string;
    now?: Date;
  }): Promise<RemovalResult>;
  ```
- Consumes: `LiveKitRoomService.revokeParticipant({ roomName, participantIdentity }): Promise<{ status: 'revoked' } | { status: 'unresolved'; reason: string }>`

Rules:

| Action | Allowed from                      | To        | Timestamp   | ClassOperation `action` |
| ------ | --------------------------------- | --------- | ----------- | ----------------------- |
| REMOVE | `ADMITTED`                        | `REMOVED` | `removedAt` | `REMOVE_PARTICIPANT`    |
| BLOCK  | `ADMITTED`, `REMOVED`, `REJECTED` | `BLOCKED` | `blockedAt` | `BLOCK_PARTICIPANT`     |

The class must be in `CREATED` or `OPEN`; otherwise the result is `class_not_open`. LiveKit is called only when the prior state was `ADMITTED`; otherwise `mediaAccess` is `NONE` and the operation completes `COMPLETED/CONFIRMED` immediately.

Flow:

1. Look up an existing `ClassOperation` by `(classroomSessionId, operationId)`.
   - If it exists with the same action and `participantId`, return a replay built from it: `ENDED` when `CONFIRMED`, else `UNRESOLVED`, or `NONE` when `externalOperationReference` is `'NO_MEDIA'`.
   - If it exists with a different action or participant, return `operation_id_reused`.
2. Run a transaction with `SELECT teacher_id, classroom_state FROM classroom_sessions WHERE id = $1 FOR UPDATE`.
   - Check owner and state, then check the participant `findFirst({ id, classroomSessionId })` and the allowed transition.
   - Update the state and timestamp.
   - Create the `ClassOperation`: `participantId`, `progressState: 'IN_PROGRESS'`, `resultState: 'PENDING'`, `startedAt: now`.
   - Create an `auditEvent` with actor USER, the same action, outcome `'REQUESTED'` and the `operationId`.
3. Outside any transaction, when the prior state was `ADMITTED`: find the active broadcast room and call `revokeParticipant`.
4. Run a second transaction:
   - Update the operation to `COMPLETED/CONFIRMED` with `completedAt` and `verifiedAt`, or `FAILED/UNRESOLVED` with `completedAt`.
   - When confirmed, update the participant to `connectionState: 'DISCONNECTED'`, `lastSeenAt: now`.
   - Create the audit event with outcome `CONFIRMED` or `UNRESOLVED`.
   - When there was no media, write `externalOperationReference: 'NO_MEDIA'` on the step-2 operation and complete it in the same transaction. Skip steps 3 and 4.

- [ ] **Step 1: Write failing unit tests**, mocking Prisma `$transaction`, `$queryRaw`, `participant`, `classOperation`, `broadcastSession`, `auditEvent` and LiveKit:
  - `removes an admitted student and ends media access`: state update `{ admissionState: 'REMOVED', removedAt: NOW }`, `revokeParticipant` called with `{ roomName: 'room-x', participantIdentity: 'student:<pid>' }`, result `{ status: 'done', admissionState: 'REMOVED', mediaAccess: 'ENDED' }`, operation completed `CONFIRMED`
  - `uses classroom-<id> when no broadcast is active`
  - `keeps the student removed and reports UNRESOLVED when LiveKit fails`: the participant update is not rolled back and the operation is `FAILED`/`UNRESOLVED`
  - `blocks a removed student without calling LiveKit` gives `mediaAccess: 'NONE'`
  - `blocks a declined (REJECTED) student`
  - `refuses REMOVE for PENDING, REJECTED, REMOVED and BLOCKED` gives `not_allowed`, and asserts no update and no LiveKit call
  - `refuses BLOCK for PENDING and BLOCKED` gives `not_allowed`
  - `second REMOVE of the same student is not_allowed and LiveKit runs once` (Review Focus 1): two sequential calls with different operationIds, the second's participant row returning `REMOVED`
  - `returns not_owner, class_not_open (ENDING, ENDED) and not_found (other class)`
  - `replays a finished operation without calling LiveKit` (Review Focus 4)
  - `returns operation_id_reused for the same operationId with another action or participant`
- [ ] **Step 2: Run** `pnpm --filter @classroomcast/api test -- participant-removal.service`. Expected: FAIL.
- [ ] **Step 3: Implement the service, the shared type changes and the module wiring.** Put `// TODO(D03): a block reaches only rows sharing this browser's classroom-scoped reference.` and `// TODO(D27): REMOVE_PARTICIPANT / BLOCK_PARTICIPANT and REQUESTED are candidate vocabulary.` at the top of the service.
- [ ] **Step 4: Run the same command.** Expected: PASS. Then run `pnpm --filter @classroomcast/api typecheck`. Expected: no errors. The shared union widening may break the exhaustive handling in `apps/web/src/features/classroom/classroom-api.ts`. If it does, run `pnpm --filter @classroomcast/web typecheck` and fix only the type narrowing there.
- [ ] **Step 5: Commit** `feat(api): remove and block participants with LiveKit revocation (T16.03, T16.04)`

---

### Task 3: REMOVE/BLOCK on the actions endpoint

**Files:**

- Modify: `apps/api/src/modules/admission/participant-action.controller.ts`
- Modify: `apps/api/test/jest/admission/participant-action.e2e-spec.ts`

**Interfaces:**

- Consumes: `ParticipantRemovalService.apply` (Task 2).
- `parseAction` accepts all four actions. `parseOperationId(body)` returns a trimmed string of 1–128 characters, `randomUUID()` when absent, and throws `400 INVALID_REQUEST` when present but invalid.
- Status mapping:

  | Service status        | HTTP response                      |
  | --------------------- | ---------------------------------- |
  | `not_found`           | 404 `NOT_FOUND`                    |
  | `not_owner`           | 403 `ACCESS_DENIED`                |
  | `class_not_open`      | 409 `CLASS_NOT_OPEN`               |
  | `not_allowed`         | 409 `NOT_ALLOWED`                  |
  | `operation_id_reused` | 409 `OPERATION_ID_REUSED`          |
  | `done`                | 200 with the Task 2 response shape |

- Update the OpenAPI `@ApiBody` enum, the response schema and `CONFLICT_CODES`.

- [ ] **Step 1: Add failing e2e tests.** Override `LiveKitRoomService` with `{ revokeParticipant: jest.fn().mockResolvedValue({ status: 'revoked' }) }`:
  - `REMOVE an admitted student → 200 REMOVED, mediaAccess ENDED, removedAt set in the database`
  - `BLOCK a removed student → 200 BLOCKED, mediaAccess NONE`
  - `REMOVE twice → second 409 NOT_ALLOWED`
  - `REMOVE with an operationId that is too long, or not a string → 400 INVALID_REQUEST`
  - `REMOVE by another teacher → 403; participant of another class → 404`
  - `LiveKit unresolved → 200 mediaAccess UNRESOLVED and class_operations row FAILED/UNRESOLVED`
- [ ] **Step 2: Run** `pnpm --filter @classroomcast/api test:e2e -- participant-action`. Expected: the new tests FAIL and the existing APPROVE/REJECT tests pass.
- [ ] **Step 3: Implement the controller changes.**
- [ ] **Step 4: Run the same command.** Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): accept REMOVE and BLOCK participant actions`

---

### Task 4: Prove the class-scoped block holds (T16.05)

**Files:**

- Create: `apps/api/test/jest/admission/participant-block.e2e-spec.ts`
- Modify only if a test exposes a gap: the guilty file among `join-eligibility.service.ts`, `student-admission.service.ts`, `realtime.server.ts`, `admitted-participant.guard.ts`

**Interfaces:**

- Consumes: the HTTP routes from Tasks 1 and 3, `POST /api/sessions/join`, `POST /api/sessions/:id/participant-session`, and `socket.io-client` as in `test/jest/realtime/socket.e2e-spec.ts`.

- [ ] **Step 1: Write e2e tests.** A student joins with a real browser cookie, the teacher approves and then blocks through the HTTP API with LiveKit overridden, then:
  - `the blocked browser joining again gets 409 BLOCKED and no new participant row`
  - `the blocked browser cannot exchange a participant session` (the response is the existing not-admitted outcome)
  - `an old admitted session cookie no longer opens a guest socket` (connect with `kind: 'guest'` gets no `session:ready`)
  - `an old admitted session cookie cannot get a subscribe token` gives 403 from `AdmittedParticipantGuard`
  - `the same browser can still join a different class` (Review Focus 5)
  - `a removed (not blocked) browser can ask to join again and is PENDING` (UI08 copy: "They can ask to join again with the code")
- [ ] **Step 2: Run** `pnpm --filter @classroomcast/api test:e2e -- participant-block`. Expected: PASS where enforcement exists. For any FAIL, fix the smallest guilty check and re-run until all PASS.
- [ ] **Step 3: Commit** `test(api): prove class-scoped block on join, session, socket and media (T16.05)`

---

### Task 5: Documentation and sprint status

**Files:**

- Modify: `docs/architecture/05-api-design.md`: add the list/detail rows, and note REMOVE/BLOCK, `operationId` and `mediaAccess` on the actions row
- Modify: `docs/development/backend-modular-monolith.md`: `Admission --> ... & LiveKit` in the flowchart, plus one sentence that Admission owns participant reads and removal
- Modify: `docs/sprints/sengleang/sprint-02.md`: set T16.01–T16.05 Status to `In review`, put the PR or branch in Evidence, and add to "Review and carry-over": D03 limit (block = one browser, one class), live sockets not closed until T16.16, retries/verification handed to Dyhengmesa T16.06–T16.08, Unblock not in scope

- [ ] **Step 1: Edit the three docs.**
- [ ] **Step 2: Run** `pnpm lint && pnpm typecheck && pnpm format:check` at the repo root, then `pnpm --filter @classroomcast/api test`. Expected: all pass.
- [ ] **Step 3: Commit** `docs: participant management API, module map and sprint status`
