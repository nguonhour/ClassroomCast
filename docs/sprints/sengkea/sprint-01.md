# Sprint 01 — Sengkea

Teacher and administrator interface and UX

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 31 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

- **Staff auth & local landing (`UI01`, `UI02`, `UI02b`, `T12.20–T12.28`)** merged in #32 and **tested locally** against live `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/auth/me` (10 Vitest + RTL tests passing).
- **Screen capture preview & cancellation (`UI07`/`UI06`, `T13.80`, `T13.87`)** implemented on `feat/teacher-classroom-ui` and **tested locally** using real `navigator.mediaDevices.getDisplayMedia()` capture, dark `#0D1117` stage preview, cancellation/stop handling, and Vitest tests.
- **Teacher classroom UI (`UI03`, `UI04`, `UI05`, `UI05b`, `UI06`, `UI14`, `T13.20–T13.35`)** and **Waiting-room approval UI (`T13.63–T13.65`, `T13.72`)** implemented on `feat/teacher-classroom-ui` with strict HTTP API clients (zero static/mock classroom fallback) and verified with 8 Vitest + RTL tests (18/18 web tests passing). Live end-to-end classroom CRUD persistence is **blocked** on backend `T13.04–T13.15`; live approve/reject calls Sengleang’s merged `POST /api/sessions/:id/participants/:pid/actions` endpoint (`#25`).

## Staff interface

Prerequisite from the roadmap — Auth contract; API integration after auth API.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T12.20 | Create login page | Give staff a form where they enter their username and password to sign in. | S / Must | Tested locally | `UI02` login screen in `apps/web/src/features/auth/login-page.tsx` + `UI01` local landing page (#32, `406ebe8`). |
| T12.21 | Create login validation | Show which required login fields need attention before submitting the form. | S / Must | Tested locally | Empty-field validation, `aria-invalid`, and password show/hide toggle in `login-page.tsx` (#32, `406ebe8`). |
| T12.22 | Connect login API | Submit the form to the backend and handle successful login or rejected credentials. | M / Must | Tested locally | Connected live to `POST /api/auth/login` (cookie credentials) in `apps/web/src/features/auth/auth-api.ts` (#32, `406ebe8`). |
| T12.23 | Create auth state | Track the current staff profile in the web app and refresh it when the page reloads. | S / Must | Tested locally | `AuthProvider` hydrated via live `GET /api/auth/me` in `apps/web/src/features/auth/auth-context.tsx` (#32, `406ebe8`). |
| T12.24 | Create protected routes | Require a valid staff session before showing protected pages. | S / Must | Tested locally | `ProtectedRoute` enforcing authentication and role checks in `apps/web/src/features/auth/protected-route.tsx` (#32, `406ebe8`). |
| T12.25 | Create role navigation | Show navigation links appropriate to the signed-in staff member’s roles. | S / Must | Tested locally | `UI02b` multi-role `PortalSelectPage` and separate `TCH`/`SYS`/`NET` portal layouts (`role-layouts.tsx`, `portal-select-page.tsx`, #32, `406ebe8`). |
| T12.26 | Create logout action | Let staff sign out, clear the displayed profile and return to the public interface. | S / Must | Tested locally | Connected live to `POST /api/auth/logout` with redirect to `/login` (#32, `406ebe8`). |
| T12.27 | Create access denied screen | Explain that the signed-in user lacks permission to open the requested page. | S / Must | Tested locally | `AccessDeniedPage` in `apps/web/src/features/auth/access-denied-page.tsx` (#32, `406ebe8`). |
| T12.28 | Test login and expiry states | Check what the user sees on successful login, rejected login and session expiry. | M / Must | Tested locally | 10 Vitest + React Testing Library tests passing in `apps/web/src/features/auth/auth.test.tsx` (#32). |

## Teacher classroom UI

Prerequisite from the roadmap — Classroom contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.20 | Create dashboard | Give the teacher a home screen for finding classrooms and starting common actions. | S / Must | Test added | `UI03` `TeacherDashboardPage` with live `/api/health` readiness check, active class card, and honest API-unavailable state (`teacher-dashboard-page.tsx`). |
| T13.21 | Create sidebar | Place links to teacher pages in a consistent navigation panel. | S / Must | Test added | Role-scoped Teacher sidebar with dynamic live-class waiting badge and Screen share shortcut (`role-layouts.tsx`). |
| T13.22 | Create classroom list | Show the classrooms returned for the current teacher, including an empty-list state. | S / Must | Test added | `ClassroomList` with loading skeleton, empty state, and responsive table (`components/classroom-list.tsx`). |
| T13.23 | Create classroom card | Summarize one classroom’s title, state and available actions in the list. | S / Must | Test added | `ClassroomCard` showing separate Class, Sharing, and Network status chips (`components/classroom-card.tsx`). |
| T13.24 | Create classroom form | Collect the settings the teacher needs to create a classroom. | S / Must | Test added | `UI04` `CreateClassroomPage` with summary sidebar and inline error summary (`create-classroom-page.tsx`). |
| T13.25 | Add capacity input | Let the teacher specify how many guests the classroom may admit. | M / Must | Test added | Integer seat validation `1–150` and `>= admittedCount` in create and edit forms (`create-classroom-page.tsx`, `edit-classroom-dialog.tsx`). |
| T13.26 | Add admission mode selector | Let the teacher choose between automatic admission and approval of requests. | M / Must | Test added | Accessible radio group (`MANUAL` / `AUTO`) matching `UI04` (`create-classroom-page.tsx`). |
| T13.27 | Connect create and list APIs | Send classroom creation requests and refresh the list with the saved result. | S / Must | Blocked | Strict HTTP client wired to `POST /api/sessions`, `GET /api/sessions`, `GET /api/scopes`, `GET /api/policy-profiles` (`classroom-api.ts`) and tested with mocked responses; blocked on backend `T13.04–T13.05` (`apps/api` currently returns `404`). |
| T13.28 | Create detail page | Show the selected classroom’s settings, state and available controls. | S / Must | Test added | `UI05`/`UI14` `ClassroomDetailPage` with separate Class closure and Network restore tracks (`classroom-detail-page.tsx`). |
| T13.29 | Create edit form | Load existing settings into editable fields and save permitted changes. | S / Must | Test added | `EditClassroomDialog` wired to `PATCH /api/sessions/:id` (`components/edit-classroom-dialog.tsx`); live persistence awaits `T13.07`. |
| T13.30 | Create cancel dialog | Ask the teacher to confirm before cancelling an unstarted classroom. | S / Must | Test added | `CancelClassroomDialog` wired to `DELETE /api/sessions/:id` (`components/cancel-classroom-dialog.tsx`); live persistence awaits `T13.08`. |
| T13.31 | Display join code | Show the current code in a form the teacher can read aloud or copy. | M / Must | Test added | `JoinCodePanel` (`72px` desktop mono, copy/replace actions) + full-screen `UI05b` `ProjectorViewPage` (`join-code-panel.tsx`, `projector-view-page.tsx`). |
| T13.32 | Generate QR | Encode the classroom join link in a QR image guests can scan. | M / Must | Test added | 100% offline inline SVG QR via `qrcode.react` in `JoinCodePanel` and `ProjectorViewPage`. |
| T13.33 | Create start action | Send the start request and display the state reported by the backend. | S / Must | Test added | `Start class` action wired to `POST /api/sessions/:id/start` (`classroom-detail-page.tsx`); live execution awaits `T13.13`. |
| T13.34 | Create end confirmation | Ask the teacher to confirm before ending the class and beginning cleanup. | S / Must | Test added | `EndClassDialog` naming consequences before calling `POST /api/sessions/:id/end` (`components/end-class-dialog.tsx`); live execution awaits `T13.15`. |
| T13.35 | Test classroom UI | Exercise creation, editing and lifecycle controls and check that the UI reflects the server’s result. | M / Must | Tested locally | 8 Vitest + React Testing Library tests passing in `apps/web/src/features/classroom/classroom.test.tsx` (18/18 total web tests). |

## Guest and approval UI

Prerequisite from the roadmap — Admission contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.63 | Create pending request list | Show the teacher which guests are waiting for a decision in this classroom. | S / Must | Test added | `WaitingRoomPanel` (`components/waiting-room-panel.tsx`) rendered in `UI06` `TeacherLivePage`; live waiting list read awaits classroom detail/participants GET endpoint (`T13.06`). |
| T13.64 | Connect approve action | Send the teacher’s approval to the API and update the request using the confirmed result. | M / Must | Test added | Wired to live `POST /api/sessions/:id/participants/:pid/actions` (`{ action: 'APPROVE' }`, merged in `#25`) with all `409` conflict codes handled (`classroom-api.ts`, `waiting-room-panel.tsx`). |
| T13.65 | Connect reject action | Send the rejection to the API and remove the request from the waiting list once confirmed. | M / Must | Test added | Wired to live `POST /api/sessions/:id/participants/:pid/actions` (`{ action: 'REJECT' }`, merged in `#25`) (`classroom-api.ts`, `waiting-room-panel.tsx`). |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.72 | Update pending list | Refresh the teacher’s waiting list when a request arrives or receives a decision. | M / Must | Test added | Manual `Refresh list` + `5s` polling in `WaitingRoomPanel` (`waiting-room-panel.tsx`); realtime push awaits backend `T13.67–T13.71`. |
| T13.80 | Create preview | Show the teacher the selected screen locally so they can check what will be shared. | S / Must | Tested locally | Real `navigator.mediaDevices.getDisplayMedia()` preview on `#0D1117` stage in `ScreenCapturePreview` + standalone `UI07` `/teacher/screen-share` page (`screen-capture-preview.tsx`, `screen-share-page.tsx`). |
| T13.87 | Handle capture cancellation | Handle the teacher dismissing the screen picker and return the controls to a usable state. | M / Must | Tested locally | Handles `AbortError`/`NotAllowedError` cancellation, browser native "Stop sharing" `track.onended`, unsupported browsers, and unmount track cleanup (`screen-capture-preview.tsx`, tested in `classroom.test.tsx`). |

## Review and carry-over

- **Backend blockers preventing live end-to-end classroom flow:**
  - `T13.04–T13.15` (Nguonhour): `/api/sessions` CRUD, start/end, and scope/profile listing endpoints are not implemented in `apps/api` yet (`404`). Frontend intentionally shows honest API-unavailable notices instead of fake/static fallback data.
  - `T13.67–T13.71`: realtime waiting-room events are not merged yet; manual refresh and `5s` polling are wired in `WaitingRoomPanel` awaiting `GET /api/sessions/:id` (`T13.06`).
  - Media controllers (`BroadcastController`, `MediaTokenController`, `MediaClosureController`) currently apply `TeacherSessionGuard` without `StaffAuthGuard` before it (noted in `docs/sprints/sengleang/sprint-01.md`); live LiveKit broadcast publishing from `UI06` awaits that guard fix + session creation.
- **Handed-over guest admission UI (`T13.54–T13.62`, `T13.66`):** Built and verified locally on `feat/guest-admission-ui` against live `StudentAdmissionController` (`#29`) with 12 Vitest + RTL tests (`53/53` total web tests passing). Task rows remain tracked under the roadmap owner in [nguonhour/sprint-01.md](../nguonhour/sprint-01.md).
- **Schema boundary respected:** Roster and attendance widgets remain omitted until `CR-01` (`docs/database/cr-01-roster-and-attendance.md`) is approved.
- **Verification on `feat/teacher-classroom-ui`:** `pnpm --filter @classroomcast/web test` (18/18), `lint`, `typecheck`, `build`, and `@classroomcast/shared` `lint`, `typecheck`, `build` all pass locally. Awaiting PR review and owner acceptance before marking tasks `Done`.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
