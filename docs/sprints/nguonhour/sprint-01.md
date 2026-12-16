# Sprint 01 — Nguonhour

Representative, backend, guest UI and integration

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 49 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

Staff login, logout, profile and guard tested locally. Staff login rate limiting, credential rejection, and the teacher-only participant decisions passed their local HTTP tests (T12.16, T12.18, T12.19).

T13.04–T13.08 passed local HTTP and PostgreSQL tests. The teacher form requires an active network scope. Cancellation records an end time for an unstarted class and releases its scope.

Guest and approval UI (`T13.54–T13.62`, `T13.66`) handed over to Sengkea, wired to live `StudentAdmissionController` endpoints (`#29`) on `feat/guest-admission-ui`, and verified with 12 Vitest + React Testing Library tests (53/53 web tests passing locally).

## Sprint planning

Prerequisite from the roadmap — Design baseline for selected work.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.39 | Assign primary owners | Choose one person responsible for delivering each task so the team knows whom to ask about progress. | M / Must | Planned | — |

## Authentication database and API

Prerequisite from the roadmap — Repository and database ready.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T12.06 | Implement password hashing | Store a salted hash for each staff password so the API can verify it at login without saving the original password. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.07 | Implement login validation | Check that the username and password are present, the credentials match, and the staff account is active. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.08 | Implement login API | Sign an existing staff member in. Create a session, set the browser cookies, and return the staff profile and session expiry. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.09 | Implement logout API | Sign out the current device by revoking its session and clearing its cookies. Other devices can stay signed in. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.10 | Implement current-user API | Let the frontend ask “Who is signed in?” and receive that staff member’s ID, username, full name and roles. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.11 | Implement session expiry | Check both expiry times. Deny access once the access token expires or the underlying session ends. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.12 | Implement secure cookies | Set Secure, HttpOnly and SameSite=Strict on the cookies so credentials travel over HTTPS, stay out of page scripts and are restricted across sites. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.13 | Implement CSRF protection | Check where browser requests come from so another website cannot use a staff member’s cookies to trigger actions such as logout. | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.14 | Implement authentication guard | Give protected endpoints one reusable check for a valid access cookie and active session. A missing or expired session gets 401. | M / Must | Tested locally | [Staff guard](../../../apps/api/src/modules/auth/staff-auth.guard.ts) · working tree, 7 Jest and 1 Chromium test passed |
| T12.15 | Implement role guard | Check whether signed-in staff have the role required for an action. Staff without the teacher role receive 403 on a teacher-only action. | M / Must | Tested locally | [Role guard](../../../apps/api/src/modules/auth/staff-role.guard.ts) · 2 [guard unit tests](../../../apps/api/src/modules/auth/staff-role.guard.spec.ts) and 27 HTTP tests across [staff auth](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) and [participant actions](../../../apps/api/test/jest/classroom/participant-action.e2e-spec.ts) passed. API lint and type-check passed. |
| T12.16 | Implement rate limiting | Limit repeated login attempts in a time window so someone cannot keep trying passwords without a pause. | M / Must | Tested locally | [Staff-auth HTTP tests](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · Concurrent attempts, 429 and Retry-After, independent clients, and login after expiry. |
| T12.18 | Test invalid credentials and disabled users | Try a wrong password, an unknown username and a disabled account. Confirm each login is denied and creates no session. | M / Must | Tested locally | [Staff-auth HTTP tests](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · Wrong password, unknown username, and disabled account return the same 401, with no cookie or session. |
| T12.19 | Test unauthorized roles | Call a protected action as staff with the wrong role. Confirm it returns 403 and the requested change never happens. | M / Must | Tested locally | [Participant action HTTP tests](../../../apps/api/test/jest/classroom/participant-action.e2e-spec.ts) · A signed-in network administrator receives 403 for approval and rejection, and the participant stays pending. |

## Classroom lifecycle

Prerequisite from the roadmap — Auth guards and schema.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.04 | Implement create API | Let a teacher create a classroom with a title, network scope, admission settings and capacity. Return its ID and joining information. | S / Must | Tested locally | [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.05 | Implement list API | Return the classrooms the signed-in user may see so the dashboard can list them. | M / Must | Tested locally | [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.06 | Implement detail API | Load one authorized classroom by ID so the teacher can see its settings and current state. | M / Must | Tested locally | [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.07 | Implement edit API | Let the owning teacher update permitted classroom settings and reject edits the current state disallows. | M / Must | Tested locally | [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.08 | Implement cancel API | Let the owning teacher cancel an unstarted classroom so it cannot open for guests. | M / Must | Tested locally | [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.09 | Implement ownership checks | Check who owns the classroom before allowing teacher actions. Knowing another classroom’s ID gives a teacher no control over it. | M / Must | Tested locally | [Classroom management HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) · Other teachers receive 404 for detail, edit and cancellation; forged `teacherId` is rejected. |
| T13.13 | Implement start API | Accept the teacher’s start request and mark the classroom active after readiness checks pass. Screen sharing starts separately. | M / Must | Tested locally | POST /api/sessions/:id/start checks scope access and code expiry. Restricted starts await T16.96. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.14 | Implement lifecycle transitions | Define which classroom states may follow one another. For example, reject a request to restart an ended classroom. | M / Must | Tested locally | Concurrent start, invalid transitions and ownership checks passed. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.15 | Implement end API | Let the owning teacher end an active class and begin shutting down guest access and media sessions. | M / Must | Tested locally | POST /api/sessions/:id/end blocks joins during ENDING. Simulated LiveKit timeout and successful retry passed. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.17 | Record lifecycle audit events | Record who performed a lifecycle action, which classroom it affected, when it happened and the outcome. | S / Must | Tested locally | Verified actor, classroom, timestamp and outcome for lifecycle changes, including a closure retry. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.18 | Reject new operations during closure | Once closing begins, reject new joins and broadcasts so cleanup can finish. | M / Must | Tested locally | Verified that late joins, broadcast starts and resumes fail during ENDING without creating new records. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |
| T13.19 | Test state transitions and ownership | Test valid and invalid state changes, including a second teacher trying to change someone else’s classroom. | M / Must | Tested locally | Verified concurrent starts, invalid transitions, cancellation, closure retry and second-teacher denial. [HTTP tests](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts) |

## Guest admission service

Prerequisite from the roadmap — Classroom state and code validation.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.50 | Add admission rate limits | Limit repeated join requests so excessive attempts cannot overwhelm admission or repeatedly guess codes. | M / Must | Tested locally | Redis checks passed for concurrent attempts, separate IPs, Retry-After and window reset. [HTTP tests](../../../apps/api/test/jest/classroom/student-admission.e2e-spec.ts) |
| T13.51 | Verify class-scoped authorization | Verify that a guest credential for one classroom cannot read admission information or grant access in another. | M / Must | Tested locally | Two occupied classrooms verified for status, exchange, subscription and stream isolation. [HTTP tests](../../../apps/api/test/jest/classroom/student-admission.e2e-spec.ts) |

## Guest and approval UI

Prerequisite from the roadmap — Admission contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.54 | Create guest landing page | Give guests a page they can open from a link or QR code to request access without a student account. | S / Must | Tested locally | Handed over to Sengkea · `UI01` [guest landing page](../../../apps/web/src/features/landing/guest-landing-page.tsx) + QR entry flow tested in [guest-admission.test.tsx](../../../apps/web/src/features/guest/guest-admission.test.tsx). |
| T13.55 | Create join code input | Let a guest enter the teacher’s code or use the code supplied by the join link. | S / Must | Tested locally | Handed over to Sengkea · `UI12` [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx) with `?code=` prefill and 6-character code validation. |
| T13.56 | Create guest name input | Collect the display name the teacher will see when deciding whom to admit. | S / Must | Tested locally | Handed over to Sengkea · `2–200` trimmed character display name field and validation in [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx). |
| T13.57 | Connect admission API | Send the code and display name to the admission API. Use the returned status to show the guest what happens next. | M / Must | Tested locally | Handed over to Sengkea · Strict HTTP client in [guest-api.ts](../../../apps/web/src/features/guest/guest-api.ts) wired to `POST /api/sessions/join` (stable UUID v4 `requestKey` across retries), `GET /api/sessions/:id/admission`, and `POST /api/sessions/:id/participant-session`. |
| T13.58 | Create waiting screen | Tell a pending guest that the teacher must approve the request before classroom access begins. | S / Must | Tested locally | Handed over to Sengkea · `UI31` [guest-waiting-page.tsx](../../../apps/web/src/features/guest/guest-waiting-page.tsx) distinguishing `NOT_STARTED` vs `OPEN`, polling admission status, and exchanging for `student_session` when admitted. |
| T13.59 | Create rejection screen | Tell the guest when the teacher rejects their request and keep classroom content inaccessible. | S / Must | Tested locally | Handed over to Sengkea · `UI35/UI36` [guest-outcome-card.tsx](../../../apps/web/src/features/guest/guest-outcome-card.tsx) + admission verification guard in [guest-classroom-page.tsx](../../../apps/web/src/features/guest/guest-classroom-page.tsx) keeping classroom content inaccessible for rejected, removed, and blocked guests. |
| T13.60 | Create full-class state | Show that the classroom is full when the server cannot allocate a seat. | S / Must | Tested locally | Handed over to Sengkea · `CLASS_FULL` (`409`) warning banner in [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx) keeping input editable for retry without invented seat counts. |
| T13.61 | Create invalid-code state | Explain that the join code is invalid or expired and let the guest enter a current code. | S / Must | Tested locally | Handed over to Sengkea · `CODE_NOT_FOUND` (`404`) and `CODE_EXPIRED` (`409`) inline + banner states in [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx) allowing immediate code correction. |
| T13.62 | Create ended state | Tell the guest the class has ended and stop offering entry to that session. | S / Must | Tested locally | Handed over to Sengkea · `CLASS_ENDED` (`409`) and `classState: 'ENDED'` outcome screen in [guest-outcome-card.tsx](../../../apps/web/src/features/guest/guest-outcome-card.tsx), [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx), [guest-waiting-page.tsx](../../../apps/web/src/features/guest/guest-waiting-page.tsx), and [guest-classroom-page.tsx](../../../apps/web/src/features/guest/guest-classroom-page.tsx). |
| T13.66 | Test guest admission states | Exercise the guest interface for approved, pending, rejected, full, invalid-code and ended outcomes. | M / Must | Tested locally | Handed over to Sengkea · 12 Vitest + React Testing Library tests passing in [guest-admission.test.tsx](../../../apps/web/src/features/guest/guest-admission.test.tsx) (`pnpm --filter @classroomcast/web test`: 53/53 passed; `lint`, `typecheck`, `build` passed). |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.67 | Initialize Socket.IO server | Start Socket.IO on the backend so the server can send updates to connected browsers. | M / Must | Tested locally | Verified WebSocket connections on the API port and rejection of untrusted origins. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) |
| T13.68 | Initialize Socket.IO client | Connect the frontend to Socket.IO so users receive changes without refreshing the page. | M / Must | Tested locally | Verified staff, waiting guest and admitted guest connections in [Chromium](../../../tests/e2e/session-management.spec.ts). |
| T13.69 | Authenticate sockets | Check the session behind each socket connection so the server knows which staff member or guest is connected. | M / Must | Tested locally | Verified cookie authentication, revoked sessions, classroom isolation and disconnection at token expiry. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) |
| T13.70 | Authorize rooms | Let the server choose which event groups a connection may join. A pending guest may receive updates only about their own request. | M / Must | Tested locally | Verified teacher ownership, role revocation, create/cancel updates and isolation between pending and admitted guests. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) |
| T13.71 | Emit admission events | Send an event when admission is requested, approved or rejected so the authorized teacher or affected guest sees the change. | M / Must | Tested locally | Verified private request and decision events, automatic admission, retries and revoked access. [Socket tests](../../../apps/api/test/jest/realtime/socket.e2e-spec.ts) · [Chromium](../../../tests/e2e/session-management.spec.ts) |
| T13.73 | Update guest status | Update the guest’s waiting screen when a decision arrives and show either classroom access or rejection. | M / Must | Tested locally | Verified approval and rejection without polling, stale response handling and opening the lesson. [Component tests](../../../apps/web/src/features/guest/guest-admission.test.tsx) · [Chromium](../../../tests/e2e/session-management.spec.ts) |
| T13.78 | Verify media authorization | Verify that the owning teacher can publish and an admitted guest can view. Check that pending or rejected guests cannot receive viewing credentials. | M / Must | Planned | — |
| T13.83 | Create guest player | Display the teacher’s live screen in the admitted guest’s browser using that guest’s viewing credential. | S / Must | Planned | — |
| T13.88 | Handle media failure | If capture, publication or playback fails, tell the affected user what failed and how to recover. | M / Must | Planned | — |
| T13.89 | Preserve unresolved closing state | If cleanup cannot be verified, keep the class marked as closing and record what needs recovery before reporting it ended. | M / Must | Planned | — |

## Review

Prerequisite from the roadmap — Sprint 1 integrated build.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T14.03 | Review acceptance evidence | Compare each delivered workflow with its acceptance criteria. Link supporting tests or demos and record gaps for follow-up. | S / Must | Planned | — |

## Your part in the shared tasks

| Task | What you do with the team |
| --- | --- |
| T11.38 | Estimate the effort for work that is ready to start. Flag dependencies that could change the estimate. |
| T13.90 | Admit two viewers, confirm both receive the teacher’s screen, then end the class and check that both lose access. |
| T14.01 | Rerun the main Sprint 1 workflows on the integrated build and demonstrate them. Record the results and any failures. |
| T14.04 | Discuss what helped or slowed the team and agree on one improvement to try next sprint. |

Update shared progress in the [team checklist](../README.md#shared-sprint-01).

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)

Task assignments follow roadmap pages 9–20. For behavior, see the API design sections on [staff authentication](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=6), [classrooms and admission](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=9), [media](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=16) and [Socket.IO events](../../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf#page=24).
