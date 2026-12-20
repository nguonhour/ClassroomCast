# Sprint 01 — Nguonhour

Representative, backend, guest UI and integration

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 39 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Sprint 1 status

**Done · 18 December 2026.** The [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) covers 39 individual tasks and all four shared tasks.

### Earlier implementation notes

Staff login, logout, profile and guard tested locally. Staff login rate limiting, credential rejection, and the teacher-only participant decisions passed their local HTTP tests (T12.16, T12.18, T12.19).

T13.04–T13.08 passed local HTTP and PostgreSQL tests. The teacher form requires an active network scope. Cancellation records an end time for an unstarted class and releases its scope.

Guest and approval UI (`T13.54–T13.62`, `T13.66`) handed over to Sengkea, wired to live `StudentAdmissionController` endpoints (`#29`) on `feat/guest-admission-ui`, and verified with 12 Vitest + React Testing Library tests (53/53 web tests passing locally).

Room authorization, admission events and guest status updates (T13.70, T13.71, T13.73) merged into `develop` in [PR #44](https://github.com/nguonhour/ClassroomCast/pull/44) (`8a0164f`). All 60 web tests and 18 Chromium tests passed locally. Approval and rejection each passed three consecutive runs.

T13.78 passed 6 HTTP and PostgreSQL tests and 107 media unit tests. The HTTP tests verify signed LiveKit permissions using test broadcast records. Disconnecting an existing viewer after removal remains unverified.

T13.83 passed a Chromium playback test at 390 px on a temporary local LiveKit server using a synthetic screen and audio track. Physical LAN playback still needs verification.

T13.88 implemented teacher capture and LiveKit publication recovery, guest reconnect and playback errors, blocked-audio guidance, and cleanup when the classroom ends. The web suite passed 71 Vitest tests, and the T13.88 Chromium failure scenario passed with capture release and guest playback retry verified.

T13.89 verified that failed media cleanup persists the classroom as `ENDING`, records the unresolved close operation and broadcast, and only transitions to `ENDED` after a successful retry. The closure service tests (7/7), database-backed recovery scenario, and web suite (71 tests) passed. The full LiveKit-backed termination scenario remains blocked by a local JWT signature mismatch.

**T13.90 · Done** · The team confirmed two-viewer playback and safe closure.

## Sprint planning

Prerequisite from the roadmap — Design baseline for selected work.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T11.39 | Assign primary owners | Choose one person responsible for delivering each task so the team knows whom to ask about progress. | M / Must | Done | Nguonhour confirmed the assignments on 29 Nov 2026. All 126 Sprint 1 IDs appear once across the [member plans](../README.md), including the ten guest UI tasks assigned to [Sengkea](../sengkea/sprint-01.md). |

## Authentication database and API

Prerequisite from the roadmap — Repository and database ready.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T12.06 | Implement password hashing | Store a salted hash for each staff password so the API can verify it at login without saving the original password. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.07 | Implement login validation | Check that the username and password are present, the credentials match, and the staff account is active. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.08 | Implement login API | Sign an existing staff member in. Create a session, set the browser cookies, and return the staff profile and session expiry. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.09 | Implement logout API | Sign out the current device by revoking its session and clearing its cookies. Other devices can stay signed in. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.10 | Implement current-user API | Let the frontend ask “Who is signed in?” and receive that staff member’s ID, username, full name and roles. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.11 | Implement session expiry | Check both expiry times. Deny access once the access token expires or the underlying session ends. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.12 | Implement secure cookies | Set Secure, HttpOnly and SameSite=Strict on the cookies so credentials travel over HTTPS, stay out of page scripts and are restricted across sites. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.13 | Implement CSRF protection | Check where browser requests come from so another website cannot use a staff member’s cookies to trigger actions such as logout. | M / Must | Done | **Tested locally** · [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.14 | Implement authentication guard | Give protected endpoints one reusable check for a valid access cookie and active session. A missing or expired session gets 401. | M / Must | Done | **Tested locally** · [Staff guard](../../../apps/api/src/modules/auth/staff-auth.guard.ts) · working tree, 7 Jest and 1 Chromium test passed |
| T12.15 | Implement role guard | Check whether signed-in staff have the role required for an action. Staff without the teacher role receive 403 on a teacher-only action. | M / Must | Done | **Tested locally** · [Role guard](../../../apps/api/src/modules/auth/staff-role.guard.ts) · 2 [guard unit tests](../../../apps/api/src/modules/auth/staff-role.guard.spec.ts) and 27 HTTP tests across [staff auth](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) and [participant actions](../../../apps/api/test/jest/admission/participant-action.e2e-spec.ts) passed. API lint and type-check passed. |
| T12.16 | Implement rate limiting | Limit repeated login attempts in a time window so someone cannot keep trying passwords without a pause. | M / Must | Done | **Tested locally** · [Staff-auth HTTP tests](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · Concurrent attempts, 429 and Retry-After, independent clients, and login after expiry. |
| T12.18 | Test invalid credentials and disabled users | Try a wrong password, an unknown username and a disabled account. Confirm each login is denied and creates no session. | M / Must | Done | **Tested locally** · [Staff-auth HTTP tests](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · Wrong password, unknown username, and disabled account return the same 401, with no cookie or session. |
| T12.19 | Test unauthorized roles | Call a protected action as staff with the wrong role. Confirm it returns 403 and the requested change never happens. | M / Must | Done | **Tested locally** · [Participant action HTTP tests](../../../apps/api/test/jest/admission/participant-action.e2e-spec.ts) · A signed-in network administrator receives 403 for approval and rejection, and the participant stays pending. |

## Classroom lifecycle

Prerequisite from the roadmap — Auth guards and schema.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.04 | Implement create API | Let a teacher create a classroom with a title, network scope, admission settings and capacity. Return its ID and joining information. | S / Must | Done | **Tested locally** · [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.05 | Implement list API | Return the classrooms the signed-in user may see so the dashboard can list them. | M / Must | Done | **Tested locally** · [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.06 | Implement detail API | Load one authorized classroom by ID so the teacher can see its settings and current state. | M / Must | Done | **Tested locally** · [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.07 | Implement edit API | Let the owning teacher update permitted classroom settings and reject edits the current state disallows. | M / Must | Done | **Tested locally** · [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.08 | Implement cancel API | Let the owning teacher cancel an unstarted classroom so it cannot open for guests. | M / Must | Done | **Tested locally** · [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.09 | Implement ownership checks | Check who owns the classroom before allowing teacher actions. Knowing another classroom’s ID gives a teacher no control over it. | M / Must | Done | **Tested locally** · [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) · Other teachers receive 404 for detail, edit and cancellation; forged `teacherId` is rejected. |
| T13.13 | Implement start API | Accept the teacher’s start request and mark the classroom active after readiness checks pass. Screen sharing starts separately. | M / Must | Done | **Tested locally** · POST /api/sessions/:id/start checks scope access and code expiry. Restricted starts await T16.96. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.14 | Implement lifecycle transitions | Define which classroom states may follow one another. For example, reject a request to restart an ended classroom. | M / Must | Done | **Tested locally** · Concurrent start, invalid transitions and ownership checks passed. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.15 | Implement end API | Let the owning teacher end an active class and begin shutting down guest access and media sessions. | M / Must | Done | **Tested locally** · POST /api/sessions/:id/end blocks joins during ENDING. Simulated LiveKit timeout and successful retry passed. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.17 | Record lifecycle audit events | Record who performed a lifecycle action, which classroom it affected, when it happened and the outcome. | S / Must | Done | **Tested locally** · Verified actor, classroom, timestamp and outcome for lifecycle changes, including a closure retry. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.18 | Reject new operations during closure | Once closing begins, reject new joins and broadcasts so cleanup can finish. | M / Must | Done | **Tested locally** · Verified that late joins, broadcast starts and resumes fail during ENDING without creating new records. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.19 | Test state transitions and ownership | Test valid and invalid state changes, including a second teacher trying to change someone else’s classroom. | M / Must | Done | **Tested locally** · Verified concurrent starts, invalid transitions, cancellation, closure retry and second-teacher denial. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |

## Guest admission service

Prerequisite from the roadmap — Classroom state and code validation.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.50 | Add admission rate limits | Limit repeated join requests so excessive attempts cannot overwhelm admission or repeatedly guess codes. | M / Must | Done | **Tested locally** · Redis checks passed for concurrent attempts, separate IPs, Retry-After and window reset. [HTTP tests](../../../apps/api/test/jest/admission/student-admission.e2e-spec.ts) |
| T13.51 | Verify class-scoped authorization | Verify that a guest credential for one classroom cannot read admission information or grant access in another. | M / Must | Done | **Tested locally** · Two occupied classrooms verified for status, exchange, subscription and stream isolation. [HTTP tests](../../../apps/api/test/jest/admission/student-admission.e2e-spec.ts) |


## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.67 | Initialize Socket.IO server | Start Socket.IO on the backend so the server can send updates to connected browsers. | M / Must | Done | **Tested locally** · Verified WebSocket connections on the API port and rejection of untrusted origins. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) |
| T13.68 | Initialize Socket.IO client | Connect the frontend to Socket.IO so users receive changes without refreshing the page. | M / Must | Done | **Tested locally** · Verified staff, waiting guest and admitted guest connections in [Chromium](../../../tests/e2e/session-management.spec.ts). |
| T13.69 | Authenticate sockets | Check the session behind each socket connection so the server knows which staff member or guest is connected. | M / Must | Done | **Tested locally** · Verified cookie authentication, revoked sessions, classroom isolation and disconnection at token expiry. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) |
| T13.70 | Authorize rooms | Let the server choose which event groups a connection may join. A pending guest may receive updates only about their own request. | M / Must | Done | **Tested locally** · Merged in [PR #44](https://github.com/nguonhour/ClassroomCast/pull/44). Verified teacher ownership, role revocation, create/cancel updates and isolation between pending and admitted guests. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) |
| T13.71 | Emit admission events | Send an event when admission is requested, approved or rejected so the authorized teacher or affected guest sees the change. | M / Must | Done | **Tested locally** · Merged in [PR #44](https://github.com/nguonhour/ClassroomCast/pull/44). Verified private request and decision events, automatic admission, retries and revoked access. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) · [Chromium](../../../tests/e2e/session-management.spec.ts) |
| T13.73 | Update guest status | Update the guest’s waiting screen when a decision arrives and show either classroom access or rejection. | M / Must | Done | **Tested locally** · Merged in [PR #44](https://github.com/nguonhour/ClassroomCast/pull/44). Verified approval and rejection without polling, stale response handling and opening the lesson. [Component tests](../../../apps/web/src/features/guest/guest-admission.test.tsx) · [Chromium](../../../tests/e2e/session-management.spec.ts) |
| T13.78 | Verify media authorization | Verify that the owning teacher can publish and an admitted guest can view. Check that pending or rejected guests cannot receive viewing credentials. | M / Must | Done | **Tested locally** · [Media authorization tests](../../../apps/api/test/jest/broadcast/teacher-media-auth.e2e-spec.ts) verified owner publishing, guest viewing only in the approved room, and denial for pending, rejected and removed guests. Run `pnpm --filter @classroomcast/api test:e2e --runInBand teacher-media-auth`. |
| T13.83 | Create guest player | Display the teacher’s live screen in the admitted guest’s browser using that guest’s viewing credential. | S / Must | Done | **Tested locally** · [Guest player](../../../apps/web/src/features/guest/guest-player.tsx) · [Chromium playback test](../../../tests/e2e/session-management.spec.ts) verified moving video, audio controls, pause, resume and leave. [Run the test](../../testing/README.md#guest-playback-t1383). |
| T13.88 | Handle media failure | If capture, publication or playback fails, tell the affected user what failed and how to recover. | M / Must | Done | **Tested locally** · [Media recovery tests](../../../apps/web/src/features/classroom/media-recovery.test.tsx) and [teacher UI tests](../../../apps/web/src/features/classroom/classroom.test.tsx): 71 web Vitest tests passed. [T13.88 Chromium scenario](../../../tests/e2e/session-management.spec.ts) passed; verified publish-failure cleanup and guest playback retry. |
| T13.89 | Preserve unresolved closing state | If cleanup cannot be verified, keep the class marked as closing and record what needs recovery before reporting it ended. | M / Must | Done | **Tested locally** · [Closure service tests](../../../apps/api/src/modules/broadcast/media-closure.service.spec.ts) (7/7), [database-backed recovery test](../../../apps/api/test/jest/broadcast/media-termination.e2e-spec.ts), and [web closure tests](../../../apps/web/src/features/classroom/classroom.test.tsx) (71 web tests). The full LiveKit-backed termination scenario is blocked by a local JWT signature mismatch. |

## Review

Prerequisite from the roadmap — Sprint 1 integrated build.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T14.03 | Review acceptance evidence | Compare each delivered workflow with its acceptance criteria. Link supporting tests or demos and record gaps for follow-up. | S / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |

## Your part in the shared tasks

| Task | What you do with the team | Status |
| --- | --- | --- |
| T11.38 | Estimate the effort for work that is ready to start. Flag dependencies that could change the estimate. | Done |
| T13.90 | Admit two viewers, confirm both receive the teacher’s screen, then end the class and check that both lose access. | Done |
| T14.01 | Rerun the main Sprint 1 workflows on the integrated build and demonstrate them. Record the results and any failures. | Done |
| T14.04 | Discuss what helped or slowed the team and agree on one improvement to try next sprint. | Done |

Update shared progress in the [team checklist](../README.md#shared-sprint-01).

## Earlier review and carry-over notes

The team approved all Sprint 1 tasks. See the [shared checklist](../README.md#shared-sprint-01).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)

Task assignments follow roadmap pages 9–20. For behavior, see the API design sections on [staff authentication](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=6), [classrooms and admission](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=9), [media](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=16) and [Socket.IO events](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=24).
