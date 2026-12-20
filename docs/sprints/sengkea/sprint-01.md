# Sprint 01 — Sengkea

Teacher and administrator interface and UX

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 41 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Sprint 1 status

**Done · 18 December 2026.** The [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) covers 41 individual tasks and all four shared tasks.

### Earlier implementation notes

- **Staff auth & local landing (`UI01`, `UI02`, `UI02b`, `T12.20–T12.28`)** merged in #32 and **tested locally** against live `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, and `/api/auth/refresh` (18 auth + 12 API client + 3 session-notice Vitest tests passing).
- **Teacher classroom management UI (`UI03`, `UI04`, `UI05`, `UI05b`, `UI14`, `T13.20–T13.35`)** merged in #35 and now **fully integrated** with Nguonhour’s live Classroom Management & Lifecycle APIs (`#36`, `6d10140`: `GET /api/scopes`, `GET /api/policy-profiles`, `POST/GET/PATCH/DELETE /api/sessions`, `POST /api/sessions/:id/join-code/rotate`, `POST /api/sessions/:id/start`, `POST /api/sessions/:id/end` including `ENDING` unresolved-closure retry) on `feat/classroom-api-integration` (**46/46 web Vitest tests passing**).
- **Screen capture preview & cancellation (`UI07`/`UI06`, `T13.80`, `T13.87`)** merged in #35 and **tested locally** using real `navigator.mediaDevices.getDisplayMedia()` capture on `#0D1117` stage.
- **Realtime pending list (`T13.72`)** wired to the single authenticated staff Socket.IO connection (`auth-context.tsx`, `classroom-context.tsx`, `waiting-room-panel.tsx`): refetches authoritative classroom state immediately on `admission:requested`, `admission:approved`, `admission:rejected`, and `session:ready` reconnect (with stale-response protection and 5s polling fallback), verified with 3 new Vitest tests (**74/74 total web tests passing**).

## Staff interface

Prerequisite from the roadmap — Auth contract; API integration after auth API.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T12.20 | Create login page | Give staff a form where they enter their username and password to sign in. | S / Must | Done | **Tested locally** · `UI02` login screen in `apps/web/src/features/auth/login-page.tsx` + `UI01` local landing page (#32, `406ebe8`). |
| T12.21 | Create login validation | Show which required login fields need attention before submitting the form. | S / Must | Done | **Tested locally** · Empty-field validation, `aria-invalid`, and password show/hide toggle in `login-page.tsx` (#32, `406ebe8`). |
| T12.22 | Connect login API | Submit the form to the backend and handle successful login or rejected credentials. | M / Must | Done | **Tested locally** · Connected live to `POST /api/auth/login` (cookie credentials + `429` rate limit handling) in `apps/web/src/features/auth/auth-api.ts` (#32, #37). |
| T12.23 | Create auth state | Track the current staff profile in the web app and refresh it when the page reloads. | S / Must | Done | **Tested locally** · `AuthProvider` hydrated via live `GET /api/auth/me` with cross-tab renewal in `apps/web/src/features/auth/auth-context.tsx` (#32, #37). |
| T12.24 | Create protected routes | Require a valid staff session before showing protected pages. | S / Must | Done | **Tested locally** · `ProtectedRoute` enforcing authentication and role checks in `apps/web/src/features/auth/protected-route.tsx` (#32, #37). |
| T12.25 | Create role navigation | Show navigation links appropriate to the signed-in staff member’s roles. | S / Must | Done | **Tested locally** · `UI02b` multi-role `PortalSelectPage` and separate `TCH`/`SYS`/`NET` portal layouts (`role-layouts.tsx`, `portal-select-page.tsx`, #32). |
| T12.26 | Create logout action | Let staff sign out, clear the displayed profile and return to the public interface. | S / Must | Done | **Tested locally** · Connected live to `POST /api/auth/logout` with redirect to `/login` (#32, #37). |
| T12.27 | Create access denied screen | Explain that the signed-in user lacks permission to open the requested page. | S / Must | Done | **Tested locally** · `AccessDeniedPage` in `apps/web/src/features/auth/access-denied-page.tsx` (#32). |
| T12.28 | Test login and expiry states | Check what the user sees on successful login, rejected login and session expiry. | M / Must | Done | **Tested locally** · 18 Vitest tests in `apps/web/src/features/auth/auth.test.tsx`, 3 in `session-expiration-notice.test.tsx`, and 12 in `api-client.test.ts` passing. |

## Teacher classroom UI

Prerequisite from the roadmap — Classroom contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.20 | Create dashboard | Give the teacher a home screen for finding classrooms and starting common actions. | S / Must | Done | **Tested locally** · `UI03` `TeacherDashboardPage` wired to live `GET /api/sessions` and `GET /api/health` (#35, #36). |
| T13.21 | Create sidebar | Place links to teacher pages in a consistent navigation panel. | S / Must | Done | **Tested locally** · Role-scoped Teacher sidebar with dynamic live-class waiting badge and Screen share shortcut (`role-layouts.tsx`, #35). |
| T13.22 | Create classroom list | Show the classrooms returned for the current teacher, including an empty-list state. | S / Must | Done | **Tested locally** · `ClassroomList` with loading skeleton, empty state, and responsive table connected to live `GET /api/sessions` (#35, #36). |
| T13.23 | Create classroom card | Summarize one classroom’s title, state and available actions in the list. | S / Must | Done | **Tested locally** · `ClassroomCard` showing separate Class, Sharing, and Network status chips + hidden join-code state (#35, `feat/classroom-api-integration`). |
| T13.24 | Create classroom form | Collect the settings the teacher needs to create a classroom. | S / Must | Done | **Tested locally** · `UI04` `CreateClassroomPage` wired to live `GET /api/scopes`, `GET /api/policy-profiles`, and `POST /api/sessions` (#35, #36, #37). |
| T13.25 | Add capacity input | Let the teacher specify how many guests the classroom may admit. | M / Must | Done | **Tested locally** · Integer seat validation `1–150` and `>= admittedCount` in create and edit forms (#35, #36). |
| T13.26 | Add admission mode selector | Let the teacher choose between automatic admission and approval of requests. | M / Must | Done | **Tested locally** · Accessible radio group (`MANUAL` / `AUTO`) matching `UI04` (#35, #36). |
| T13.27 | Connect create and list APIs | Send classroom creation requests and refresh the list with the saved result. | S / Must | Done | **Tested locally** · Wired via `staffApiFetch` to live `POST /api/sessions`, `GET /api/sessions`, `GET /api/scopes`, `GET /api/policy-profiles` (`classroom-api.ts`, `classroom-context.tsx`, #36, #37 `tests/phase6/classroom.spec.ts`). |
| T13.28 | Create detail page | Show the selected classroom’s settings, state and available controls. | S / Must | Done | **Tested locally** · `UI05`/`UI14` `ClassroomDetailPage` wired to live `GET /api/sessions/:id` with separate Class closure and Network restore tracks (#35, #36). |
| T13.29 | Create edit form | Load existing settings into editable fields and save permitted changes. | S / Must | Done | **Tested locally** · `EditClassroomDialog` wired to live `PATCH /api/sessions/:id`, preserving in-memory join code and guarding profile edits to `CREATED` classes (#35, #36, `feat/classroom-api-integration`). |
| T13.30 | Create cancel dialog | Ask the teacher to confirm before cancelling an unstarted classroom. | S / Must | Done | **Tested locally** · `CancelClassroomDialog` wired to live `DELETE /api/sessions/:id`, marking class `ENDED` and refreshing free kits (#35, #36, `feat/classroom-api-integration`). |
| T13.31 | Display join code | Show the current code in a form the teacher can read aloud or copy. | M / Must | Done | **Tested locally** · `JoinCodePanel` + `UI05b` `ProjectorViewPage` with copy, hidden-after-refresh handling, and live `POST /api/sessions/:id/join-code/rotate` (#35, #36, `feat/classroom-api-integration`). |
| T13.32 | Generate QR | Encode the classroom join link in a QR image guests can scan. | M / Must | Done | **Tested locally** · 100% offline inline SVG QR via `qrcode.react` in `JoinCodePanel` and `ProjectorViewPage` (#35, #36). |
| T13.33 | Create start action | Send the start request and display the state reported by the backend. | S / Must | Done | **Tested locally** · `Start class` action wired to live `POST /api/sessions/:id/start` (`6d10140`), preserving in-memory join code and mapping `409` conflicts (unverified restrictions, expired code/scope) to plain-English alerts (`classroom-api.ts`, `classroom-detail-page.tsx`). |
| T13.34 | Create end confirmation | Ask the teacher to confirm before ending the class and beginning cleanup. | S / Must | Done | **Tested locally** · `EndClassDialog` + `UI14` closure tracks wired to live `POST /api/sessions/:id/end` (`6d10140`), including `ENDING` unresolved media closure state (`Class ending — cleanup unresolved`), `Retry closing class`, and freeing kits once `ENDED` is confirmed (`classroom-detail-page.tsx`, `teacher-live-page.tsx`, `classroom-card.tsx`). |
| T13.35 | Test classroom UI | Exercise creation, editing and lifecycle controls and check that the UI reflects the server’s result. | M / Must | Done | **Tested locally** · 13 Vitest + React Testing Library tests passing in `apps/web/src/features/classroom/classroom.test.tsx` (46/46 total web tests). |

## Guest and approval UI

Prerequisite from the roadmap — Admission contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.63 | Create pending request list | Show the teacher which guests are waiting for a decision in this classroom. | S / Must | Done | **Tested locally** · `WaitingRoomPanel` (`components/waiting-room-panel.tsx`) reads `participants` from live `GET /api/sessions/:id` (#35, #36, `6d10140`). |
| T13.64 | Connect approve action | Send the teacher’s approval to the API and update the request using the confirmed result. | M / Must | Done | **Tested locally** · Wired to live `POST /api/sessions/:id/participants/:pid/actions` (`{ action: 'APPROVE' }`, `#25`, `#33`) with all `409` conflict codes handled (`classroom-api.ts`, `waiting-room-panel.tsx`). |
| T13.65 | Connect reject action | Send the rejection to the API and remove the request from the waiting list once confirmed. | M / Must | Done | **Tested locally** · Wired to live `POST /api/sessions/:id/participants/:pid/actions` (`{ action: 'REJECT' }`, `#25`, `#33`) (`classroom-api.ts`, `waiting-room-panel.tsx`). |
| T13.54 | Create guest landing page | Give guests a page they can open from a link or QR code to request access without a student account. | S / Must | Done | **Tested locally** · Handed over to Sengkea (#39) · `UI01` [guest landing page](../../../apps/web/src/features/landing/guest-landing-page.tsx) + QR entry flow tested in [guest-admission.test.tsx](../../../apps/web/src/features/guest/guest-admission.test.tsx). |
| T13.55 | Create join code input | Let a guest enter the teacher’s code or use the code supplied by the join link. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `UI12` [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx) with `?code=` prefill and 6-character code validation. |
| T13.56 | Create guest name input | Collect the display name the teacher will see when deciding whom to admit. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `2–200` trimmed character display name field and validation in [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx). |
| T13.57 | Connect admission API | Send the code and display name to the admission API. Use the returned status to show the guest what happens next. | M / Must | Done | **Tested locally** · Handed over to Sengkea · Strict HTTP client in [guest-api.ts](../../../apps/web/src/features/guest/guest-api.ts) wired to `POST /api/sessions/join` (stable UUID v4 `requestKey` across retries), `GET /api/sessions/:id/admission`, and `POST /api/sessions/:id/participant-session`. |
| T13.58 | Create waiting screen | Tell a pending guest that the teacher must approve the request before classroom access begins. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `UI31` [guest-waiting-page.tsx](../../../apps/web/src/features/guest/guest-waiting-page.tsx) distinguishing `NOT_STARTED` vs `OPEN`, polling admission status, and exchanging for `student_session` when admitted. |
| T13.59 | Create rejection screen | Tell the guest when the teacher rejects their request and keep classroom content inaccessible. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `UI35/UI36` [guest-outcome-card.tsx](../../../apps/web/src/features/guest/guest-outcome-card.tsx) + admission verification guard in [guest-classroom-page.tsx](../../../apps/web/src/features/guest/guest-classroom-page.tsx) keeping classroom content inaccessible for rejected, removed, and blocked guests. |
| T13.60 | Create full-class state | Show that the classroom is full when the server cannot allocate a seat. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `CLASS_FULL` (`409`) warning banner in [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx) keeping input editable for retry without invented seat counts. |
| T13.61 | Create invalid-code state | Explain that the join code is invalid or expired and let the guest enter a current code. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `CODE_NOT_FOUND` (`404`) and `CODE_EXPIRED` (`409`) inline + banner states in [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx) allowing immediate code correction. |
| T13.62 | Create ended state | Tell the guest the class has ended and stop offering entry to that session. | S / Must | Done | **Tested locally** · Handed over to Sengkea · `CLASS_ENDED` (`409`) and `classState: 'ENDED'` outcome screen in [guest-outcome-card.tsx](../../../apps/web/src/features/guest/guest-outcome-card.tsx), [guest-join-page.tsx](../../../apps/web/src/features/guest/guest-join-page.tsx), [guest-waiting-page.tsx](../../../apps/web/src/features/guest/guest-waiting-page.tsx), and [guest-classroom-page.tsx](../../../apps/web/src/features/guest/guest-classroom-page.tsx). |
| T13.66 | Test guest admission states | Exercise the guest interface for approved, pending, rejected, full, invalid-code and ended outcomes. | M / Must | Done | **Tested locally** · Handed over to Sengkea · 12 Vitest + React Testing Library tests passing in [guest-admission.test.tsx](../../../apps/web/src/features/guest/guest-admission.test.tsx) (`pnpm --filter @classroomcast/web test`: 53/53 passed; `lint`, `typecheck`, `build` passed). |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.72 | Update pending list | Refresh the teacher’s waiting list when a request arrives or receives a decision. | M / Must | Done | **Tested locally** · Subscribed to staff Socket.IO `admission:requested`, `admission:approved`, `admission:rejected`, and `session:ready` events (`auth-context.tsx`, `classroom-context.tsx`) with stale-response ordering plus manual `Refresh list` and `5s` polling fallback (`waiting-room-panel.tsx`); verified in [classroom.test.tsx](../../../apps/web/src/features/classroom/classroom.test.tsx) (`74/74` web tests passing). |
| T13.80 | Create preview | Show the teacher the selected screen locally so they can check what will be shared. | S / Must | Done | **Tested locally** · Real `navigator.mediaDevices.getDisplayMedia()` preview on `#0D1117` stage in `ScreenCapturePreview` + standalone `UI07` `/teacher/screen-share` page (#35). |
| T13.87 | Handle capture cancellation | Handle the teacher dismissing the screen picker and return the controls to a usable state. | M / Must | Done | **Tested locally** · Handles `AbortError`/`NotAllowedError` cancellation, browser native "Stop sharing" `track.onended`, unsupported browsers, and unmount track cleanup (#35, tested in `classroom.test.tsx`). |

## Earlier review and carry-over notes

- **Notes:**
  - Starting a class with a restriction profile returns `409` until network enforcement verification (`T16.96`) is implemented; UI guides the teacher to choose `No restrictions` before starting.
- **Schema boundary respected:** Roster and attendance widgets remain omitted until `CR-01` (`docs/database/cr-01-roster-and-attendance.md`) is approved.
- **Verification on `feat/teacher-waiting-realtime`:** `pnpm --filter @classroomcast/web test` (74/74), `lint`, `typecheck`, `build` all pass locally. All 31 individual Sprint 1 tasks (+ 10 handed-over guest admission UI tasks merged in #39) are now `Tested locally`; awaiting PR review, owner acceptance, and shared Sprint 1 testing (`T13.90`, `T14.01`, `T14.04`).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
