# Sprint 01 — Sengleang

Database, REST APIs, admission and attendance

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 31 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Sprint 1 status

**Done · 18 December 2026.** The [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) covers 31 individual tasks and all four shared tasks.

### Earlier implementation notes

Auth schema, join-code lifecycle, eligibility, atomic seat allocation (T13.41) and the admission flow (T13.42–T13.45, with the teacher approve and reject endpoint) are merged with their tests (T13.52, T13.53) in #25. The admission_requests, participant_sessions and media_grants tables (T13.36, T13.38, T13.75) are merged in #26 but still need the database owner's decision on CR-02. Session persistence tests (T12.17) are on their own branch: a staff session survives an API restart, and each request rereads account status and roles from PostgreSQL. Next: the CR-02 decision; the missing refresh endpoint and sessions that come back when a disabled account is re-enabled are flagged to the auth owner. T13.53 stays blocked until D02 sets the request timeout. The student credential, admitted session, status API and duplicate rule (T13.46–T13.49) are built and tested on their own branch, provisionally: student identity (D03) is still pending, and every choice it covers is marked `TODO(D03)`. After review on #29, T13.49 also recognises a retry whose first response and cookie were lost, through a browser-made `requestKey` (tested locally; the join screen must send it).

## Authentication database and API

Prerequisite from the roadmap — Repository and database ready.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T12.01 | Create users table | Store each staff member’s identity, login name, password hash and account status. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.02 | Create roles table | Define the named staff roles the application can assign and check. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.03 | Create user_roles table | Link staff accounts to their roles so one account can hold the required permissions. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.04 | Create auth_sessions table | Store issued staff sessions so the backend can check expiry and revoke access. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.05 | Seed staff roles | Populate the initial staff roles so a fresh development database can assign them. | M / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.17 | Test session persistence | Sign in and verify later requests can find the saved session and that revocation takes effect. | M / Must | Done | **Test added** · [13804ac](https://github.com/nguonhour/ClassroomCast/commit/13804ac) |

## Classroom lifecycle

Prerequisite from the roadmap — Auth guards and schema.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.01 | Create network scopes schema | Store the portable networks that classrooms and enforcement permissions can reference. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.02 | Create baseline profile schema | Define how a classroom can refer to a saved baseline restriction profile. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.03 | Create classrooms table | Store each classroom’s owner, settings and lifecycle state under a stable ID. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.10 | Generate secure join code | Generate a joining code that guests can enter and store its verifier securely. | M / Must | Done | **Implemented** · [e10a086](https://github.com/nguonhour/ClassroomCast/commit/e10a086) |
| T13.11 | Implement code expiry | Stop accepting a classroom’s code after its validity period ends. | M / Must | Done | **Implemented** · [e10a086](https://github.com/nguonhour/ClassroomCast/commit/e10a086) |
| T13.12 | Implement code rotation | Let the teacher replace a join code and invalidate the previous one. | M / Must | Done | **Implemented** · [e10a086](https://github.com/nguonhour/ClassroomCast/commit/e10a086) |
| T13.16 | Create audit log schema | Store traceable records of who performed important actions, when and on which classroom. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |

## Guest admission service

Prerequisite from the roadmap — Classroom state and code validation.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.36 | Create admission_requests table | Store a guest’s join request, the target class and the current decision. | S / Must | Done | **Implemented** · [789dede](https://github.com/nguonhour/ClassroomCast/commit/789dede) |
| T13.37 | Create participants table | Keep a classroom-specific identity for each admitted guest. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.38 | Create participant_sessions table | Track the sessions through which an admitted participant can access the classroom. | S / Must | Done | **Implemented** · [789dede](https://github.com/nguonhour/ClassroomCast/commit/789dede) |
| T13.39 | Validate join code | Find the classroom for the supplied code and check that the code is current. | M / Must | Done | **Implemented** · [6666e20](https://github.com/nguonhour/ClassroomCast/commit/6666e20) |
| T13.40 | Validate active class and eligibility | Check the class is open for joining and that this guest is eligible to enter. | M / Must | Done | **Implemented** · [6666e20](https://github.com/nguonhour/ClassroomCast/commit/6666e20) |
| T13.41 | Allocate seats atomically | Reserve a seat in one database operation or transaction so two guests cannot take the last place. | M / Must | Done | **Test added** · [fe1d911](https://github.com/nguonhour/ClassroomCast/commit/fe1d911) |
| T13.42 | Implement automatic admission | Admit an eligible guest immediately when the classroom uses automatic admission. | M / Must | Done | **Test added** · [7bbeeba](https://github.com/nguonhour/ClassroomCast/commit/7bbeeba) |
| T13.43 | Implement pending request | Save the request as waiting when the teacher must make the admission decision. | M / Must | Done | **Test added** · [f82fb73](https://github.com/nguonhour/ClassroomCast/commit/f82fb73) |
| T13.44 | Implement approval with final recheck | Recheck eligibility and capacity when the teacher approves, then grant the seat if still available. | M / Must | Done | **Test added** · [0d1cc2a](https://github.com/nguonhour/ClassroomCast/commit/0d1cc2a), [2774619](https://github.com/nguonhour/ClassroomCast/commit/2774619) |
| T13.45 | Implement rejection | Save the teacher’s rejection and deny classroom access for that request. | M / Must | Done | **Test added** · [48d60cb](https://github.com/nguonhour/ClassroomCast/commit/48d60cb), [2774619](https://github.com/nguonhour/ClassroomCast/commit/2774619) |
| T13.46 | Issue pending credential | Give a waiting guest a credential limited to checking their own request. | M / Must | Done | **Test added** · [6ff7bbf](https://github.com/nguonhour/ClassroomCast/commit/6ff7bbf) |
| T13.47 | Exchange admitted session | After approval, exchange the guest’s pending credential for the admitted session. | M / Must | Done | **Test added** · [6ff7bbf](https://github.com/nguonhour/ClassroomCast/commit/6ff7bbf) |
| T13.48 | Implement status API | Let the guest retrieve the current decision for their own request. | M / Must | Done | **Test added** · [6ff7bbf](https://github.com/nguonhour/ClassroomCast/commit/6ff7bbf) |
| T13.49 | Prevent duplicate requests | Recognize repeated submissions so retries do not create extra requests or seats. | M / Must | Done | **Tested locally** · [6ff7bbf](https://github.com/nguonhour/ClassroomCast/commit/6ff7bbf), [989bfc8](https://github.com/nguonhour/ClassroomCast/commit/989bfc8), [8f0e9c8](https://github.com/nguonhour/ClassroomCast/commit/8f0e9c8) |
| T13.52 | Test last-seat race | Submit two eligible requests for the final seat and verify only one guest receives it. | M / Must | Done | **Test added** · [1a93596](https://github.com/nguonhour/ClassroomCast/commit/1a93596) |
| T13.53 | Test rejected and expired requests | Check that rejected and expired requests cannot become usable guest sessions under the agreed expiry rules. | M / Must | Done | **Blocked** · [421af57](https://github.com/nguonhour/ClassroomCast/commit/421af57) |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.74 | Create broadcast_sessions table | Record each broadcast’s classroom, current state and start or stop details. | S / Must | Done | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.75 | Create media_grants table | Record who may publish or view a particular broadcast and when that permission ends. | S / Must | Done | **Implemented** · [789dede](https://github.com/nguonhour/ClassroomCast/commit/789dede) |

## Earlier review and carry-over notes

The team approved all Sprint 1 tasks. See the [shared checklist](../README.md#shared-sprint-01).

- **T13.01, T13.02** · `enforcement_scopes`, `policy_profiles` and `policy_versions` were created with the MVP schema in 1548758.
- **T13.41** · 18 database tests pass locally, including ten concurrent admissions into three seats and one approval sent five times at once. Both race tests fail when the class-row lock is removed. Awaiting review.
- **T13.43** · 14 database tests pass locally: a valid request saves a `PENDING` participant with a trimmed 2–200 character name and its own random identity reference; nothing is saved for a bad name, unknown or expired code, ended class or full class. Assumed, pending approval: the 2-character name minimum from UI12 (MVP-D02). Requests do not expire (D02), and every request adds a new participant until D03 settles reference reuse (T13.49). No HTTP endpoint yet: returning the reference to the browser is T13.46 (D03).
- **T13.42** · 6 database tests pass locally: an `AUTO` class admits a joining student through the seat allocation (T13.41), a `MANUAL` class keeps them waiting, and ten students joining three seats at once always gives exactly three admitted; the race test fails when the seat lock is bypassed. Students waiting in an `AUTO` class (not started, or the last seat just went) are not admitted later: that needs the start-class operation, and seat reservation and timeout wait on D02. [Roles and permissions](../../requirements/roles-and-permissions.md) says "no automatic admission" for requesting admission, which conflicts with `AUTO` mode (D25) and TC-ADM01; the wording needs clarifying.
- **T13.44** · 13 new database tests pass locally. Only the owning teacher can approve (TC-ADM04). The seat allocation now also rechecks code expiry and block under the class-row lock (BR03), so a class ending, code expiring, block or full class while the student waits stops the approval (TC-ADM05); automatic admission gets the same checks. Only the class's current code is checked, because no field records which code a student used. With an expired code the teacher cannot approve anyone until the code is replaced: confirm with the pilot teacher. Approvals are not audited yet. Endpoint added in 2774619 (see below).
- **T13.45** · 10 new database tests pass locally. Only the owning teacher can reject, and only a student who is still waiting. Rejection takes the same class-row lock as admission, so when approval and rejection of one student arrive at once only the first changes the student; the race test fails when the lock is removed. A rejected student cannot be approved later, which covers the rejected-request part of T13.53; its expired-request part waits on D02. Rejection is allowed in any class state, ended included, since no rule says otherwise. Rejections are not audited yet. Endpoint added in 2774619 (see below).
- **T13.44, T13.45 endpoint** · `POST /api/sessions/:id/participants/:pid/actions` with `APPROVE` or `REJECT`, documented in Swagger; request, response and error types are in `@classroomcast/shared` for T13.64–T13.65. 20 HTTP tests pass locally with real staff sign-in: no session gives 401, staff without the teacher role 403, another teacher's class 403 `ACCESS_DENIED`, and a decision that no longer applies 409 with its code. No `operationId` is taken, because nothing would store it; a repeated decision gets 409 `NOT_PENDING`. **For the media owners:** the broadcast, media-token and media-closure endpoints use only `TeacherSessionGuard`, which needs `StaffAuthGuard` before it to find the signed-in user. Without it this endpoint refused every signed-in teacher with 401, so those endpoints probably do too.
- **T13.52** · 3 database tests pass locally for TC-ADM06, each over ten classes with one free seat: two teacher approvals, two students joining an `AUTO` class, and an approval racing an automatic join. Every class ends with exactly its capacity admitted. All three fail when the class-row lock is removed from the seat allocation.
- **T13.53 (Blocked by D02)** · 6 database tests pass locally for TC-ADM03: students go through the real join and teacher decisions, then ask the guard that protects every student media route. Waiting and rejected students are refused; a rejected student cannot be approved later; a student whose join code expires while waiting cannot be approved until the code is replaced; an approved student is let in. Four tests fail when the guard stops checking for `ADMITTED`. The guard is called directly because no middleware puts a student session on a request yet (D03). Timed-out requests cannot be tested until D02 sets the timeout.
- **Test tooling** · ecd765c adds `apps/api/test/tsconfig.json`, so editors and ESLint see the Jest types in integration tests. It shows that `test/media-termination.e2e-spec.ts` (765ce35) imports a moved fixture and sits outside `test/jest`, so Jest never runs it; moved and fixed, it needs `LIVEKIT_API_SECRET` to match in `apps/api/.env` and `infrastructure/docker/.env`. For the media owner.
- **T13.36, T13.38, T13.75** · Built at the member's instruction although D25 leaves them out of the MVP; [CR-02](../../database/cr-02-admission-requests-and-participant-sessions.md) records the tables for the database owner to approve, change or reject. `pnpm db:test` passes with 25 new constraint checks. No application code writes the tables yet: `Participant` keeps admission and connection state, and the media token service does not record grants. `media_grants` never stores the signed token, and setting `revoked_at` does not revoke LiveKit access.
- **T13.46–T13.49 (provisional, D03 pending)** · Built at the member's instruction on 11 December 2026 before D03 is decided; every choice below is assumed, pending approval, and marked `TODO(D03)` in code. 53 HTTP tests pass locally (`test/jest/classroom/student-admission.e2e-spec.ts`), and all 195 API database and HTTP tests still pass.
  - **T13.46** · `POST /api/sessions/join` with `code` and `displayName` saves the request and sets `student_pending`: 32 random bytes in a Secure, HttpOnly, SameSite=Strict cookie on `/api/sessions`, kept until the browser closes (no timeout until D02). The database stores only an HMAC of it keyed by class, so the same browser has an unlinkable reference in each class. Errors: `400 INVALID_REQUEST` or `INVALID_NAME`, `404 CODE_NOT_FOUND`, `409 CODE_EXPIRED`, `CLASS_ENDED`, `CLASS_FULL` or `BLOCKED`. Not rate limited yet.
  - **T13.47** · `POST /api/sessions/:id/participant-session` exchanges the pending credential of an admitted student for `student_session`, a 15-minute signed token for that participant and class; the browser exchanges again while still admitted. Anything but `ADMITTED` gets `409 NOT_ADMITTED`. `ParticipantSessionMiddleware` puts it on the request for `AdmittedParticipantGuard`, so the student media routes now work with a real session: the pending credential alone gets 401, another class or a removed student 403. The token key is derived from `STAFF_JWT_SECRET` and does not verify as a staff session. Nothing is written to `participant_sessions` (CR-02 not approved).
  - **T13.48** · `GET /api/sessions/:id/admission` returns only this browser's own participant: admission state, `NOT_STARTED`, `OPEN` or `ENDED` class state, and request and admission times. `401 CREDENTIAL_REQUIRED` without the cookie, `404 NOT_FOUND` for a class it never asked to join.
  - **T13.49** · One participant per browser per class, as the V1.0 prototype does (UI31, UI35): asking again with the credential returns the same row. Still waiting, it keeps waiting under the new name; admitted, it keeps its seat even in a full class; declined or removed, it waits again on the same row, keeping its first request time; blocked, `409 BLOCKED`. A per-browser lock makes ten copies of one first request add one row and, in an automatic class, take one seat; retries from an admitted browser take no extra seat. Both race tests fail every time without the lock. Lost first response (review on #29): when the server saves a first join but the browser never gets the response or cookie, a retry without the cookie used to add a second participant. The browser now sends a `requestKey` (a UUID made before its first submit and resent unchanged on every retry, as in the API design); with no cookie, the server derives the credential from it, so the retry returns the same participant and cookie. 11 tests cover it: a manual class shows one waiting student, an automatic class uses one seat, ten retries at once add one row in both modes, different keys stay apart, a cookie wins over a key, a malformed key is refused, and a retry without a key still counts as a new student. The first 7 fail without the fix. **Tested locally**, not Done: it still needs review on #29, and the join screen (UI12, T13.57) must send the key, which it does not yet because the screen is not built. Limits: a browser that cleared its cookie is a new student, and no unique index enforces one row per reference (D28 keeps it for D03).
  - **Needs confirmation** · Whether a declined student may ask again (the prototype allows it; T13.45 only stops approving the declined row itself), the credential and session lifetimes, and the 2-character name minimum (MVP-D02).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
