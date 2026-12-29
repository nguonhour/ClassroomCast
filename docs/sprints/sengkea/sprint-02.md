# Sprint 02 — Sengkea

Teacher, administrator and guest UI, frontend integration and UX

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 37 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

In progress (28 December 2026). Participant management UI (`T16.09–T16.13`, PR #63) and Teacher broadcast controls UI (`T16.44–T16.47`, PR #72) are merged into `develop`. Restriction profiles & policy enforcement status UI (`T16.65–T16.70`, `T16.93–T16.95`) is implemented, rebased onto latest `develop` (`130884a`), and integrated with merged PR #61, PR #66, PR #67, PR #71, PR #80 (`T16.63`), and PR #81 (`T16.96`, `T16.97`) on `feat/restriction-profiles-ui`. Upstream backend APIs for Expected Roster & Attendance (PR #74–#76) and Staff Administration/Audit/Settings (PR #82) are now merged on `develop` for the next Sprint 2 UI branches.

## Participant management

Prerequisite from the roadmap — Admission and media grants.

| Task   | Deliverable                 | What you do                                                                                  | Size / priority | Status         | Evidence                                                                                                                                                                                       |
| ------ | --------------------------- | -------------------------------------------------------------------------------------------- | --------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.09 | Create roster UI            | Show the teacher who has joined this class and which participant controls are available.     | S / Must        | Tested locally | `feat/participant-ui`: `pages/participants-page.tsx` (UI08 without CR-01 attendance columns), `routes.tsx`, `layouts/teacher-portal-layout.tsx`, `classroom-card.tsx`, `participants.test.tsx` |
| T16.10 | Create status indicator     | Show each participant’s current connection or access state beside their name.                | S / Must        | Tested locally | `feat/participant-ui`: `participant-status-indicator.tsx`, `participant-detail-dialog.tsx` (`T16.02`), `status-helpers.ts`, `participants.test.tsx`                                            |
| T16.11 | Create remove dialog        | Ask the teacher to confirm the selected participant before ending that participant’s access. | S / Must        | Tested locally | `feat/participant-ui`: `remove-participant-dialog.tsx`, `participants.test.tsx`                                                                                                                |
| T16.12 | Create block dialog         | Explain the effect on future joins and ask the teacher to confirm the block.                 | S / Must        | Tested locally | `feat/participant-ui`: `block-participant-dialog.tsx` (`TODO(D03)`), `participants.test.tsx`                                                                                                   |
| T16.13 | Connect participant actions | Call the participant API from the teacher controls and display the confirmed outcome.        | M / Must        | Tested locally | `feat/participant-ui`: `participant-api.ts`, `classroom-context.tsx`, `participants-page.tsx`, `pages/teacher-live-page.tsx`, wired to PR #53 & PR #54 (`participants.test.tsx`)               |
| T16.14 | Create removed screen       | Tell a removed guest that the teacher ended their current classroom access.                  | S / Must        | Tested locally | Already present in `apps/web/src/features/guest/guest-outcome-card.tsx` (`guest-admission.test.tsx`); reassigned to Nguonhour in Sprint 2 day-by-day plan                                      |
| T16.15 | Create blocked screen       | Tell a blocked guest that they cannot re-enter the affected classroom.                       | S / Must        | Tested locally | Already present in `apps/web/src/features/guest/guest-outcome-card.tsx` (`guest-admission.test.tsx`); reassigned to Nguonhour in Sprint 2 day-by-day plan                                      |

## Attendance

Prerequisite from the roadmap — Confirmed attendance rules; admission.

| Task   | Deliverable              | What you do                                                                               | Size / priority | Status         | Evidence                                                                                                                                                                                            |
| ------ | ------------------------ | ----------------------------------------------------------------------------------------- | --------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.31 | Create roster UI         | Let the teacher view and maintain the list of expected students for this class.           | S / Must        | Tested locally | `feat/roster-attendance-ui`: `features/attendance/pages/roster-editor-page.tsx` (`UI20`), `components/remove-roster-entry-dialog.tsx`, `attendance-api.ts`, `attendance.test.tsx`                   |
| T16.32 | Create CSV import UI     | Let the teacher select a roster CSV and see which rows imported or need correction.       | S / Must        | Tested locally | `feat/roster-attendance-ui`: `features/attendance/pages/roster-import-page.tsx` (`UI21`, server `dryRun=true` preview + `ADD`/`REPLACE`), `attendance.test.tsx`                                     |
| T16.33 | Create attendance table  | Display expected students alongside their attendance result and relevant time.            | S / Must        | Tested locally | `feat/roster-attendance-ui`: `features/attendance/pages/attendance-dashboard-page.tsx` (`UI09`, filters, manual guest matching, finalise, `attendance:changed` live updates), `attendance.test.tsx` |
| T16.34 | Create summary cards     | Show attendance totals so the teacher can spot pending matches or absences.               | S / Must        | Tested locally | `feat/roster-attendance-ui`: `features/attendance/components/attendance-summary-cards.tsx` (`UI09` live region totals & attendance rate), `attendance.test.tsx`                                     |
| T16.35 | Create correction dialog | Show the current attendance result and collect the teacher’s corrected result and reason. | S / Must        | Tested locally | `feat/roster-attendance-ui`: `features/attendance/components/attendance-correction-dialog.tsx` (`UI22`, automatic vs corrected status, 10–500 char reason, undo), `attendance.test.tsx`             |

## Broadcast controls

Prerequisite from the roadmap — Basic broadcast verified.

| Task   | Deliverable                     | What you do                                                                                | Size / priority | Status         | Evidence                                                                                                                                                                         |
| ------ | ------------------------------- | ------------------------------------------------------------------------------------------ | --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.44 | Create microphone toggle        | Let the teacher mute or unmute the microphone and see its current state.                   | S / Must        | Tested locally | `feat/broadcast-controls-ui` (+ PR #60): `audio-capabilities.ts`, `components/broadcast-controls-bar.tsx`, `components/screen-capture-preview.tsx`, `media-recovery.test.tsx`    |
| T16.45 | Create pause and resume buttons | Connect pause and resume controls to the broadcast and show the confirmed state.           | S / Must        | Tested locally | `feat/broadcast-controls-ui` (+ PR #60): `teacher-publication.ts`, `components/broadcast-controls-bar.tsx`, `components/screen-capture-preview.tsx`, `media-recovery.test.tsx`   |
| T16.46 | Create stop dialog              | Ask the teacher to confirm before stopping the shared stream.                              | S / Must        | Tested locally | `feat/broadcast-controls-ui`: `components/stop-broadcast-dialog.tsx`, `components/screen-capture-preview.tsx`, `broadcast-controls.test.tsx`                                     |
| T16.47 | Create broadcast status         | Display whether media is starting, live, paused, stopped or experiencing a failure.        | S / Must        | Tested locally | `feat/broadcast-controls-ui`: `components/broadcast-status-indicator.tsx`, `components/screen-capture-preview.tsx`, `pages/screen-share-page.tsx`, `broadcast-controls.test.tsx` |
| T16.48 | Create fullscreen control       | Let a guest expand the viewing area to fullscreen and return to the page.                  | S / Must        | Tested locally | Already present in `apps/web/src/features/guest/components/guest-player.tsx` (`guest-admission.test.tsx`); reassigned to Nguonhour in Sprint 2 day-by-day plan                   |
| T16.49 | Create volume control           | Let each guest adjust their own playback volume.                                           | S / Must        | Tested locally | Already present in `apps/web/src/features/guest/components/guest-player.tsx` (`guest-admission.test.tsx`); reassigned to Nguonhour in Sprint 2 day-by-day plan                   |
| T16.50 | Create paused state             | Tell viewers that the teacher paused sharing while they remain connected to the classroom. | S / Must        | Tested locally | Present in `apps/web/src/features/guest/components/guest-player.tsx` & `guest-stream.ts` (wired to `broadcast:state` in PR #60); reassigned to Nguonhour                         |
| T16.51 | Create waiting state            | Show a waiting message when an admitted guest has no active stream to watch yet.           | S / Must        | Tested locally | Already present in `apps/web/src/features/guest/components/guest-player.tsx` (`guest-admission.test.tsx`); reassigned to Nguonhour in Sprint 2 day-by-day plan                   |

## Restriction profiles

Prerequisite from the roadmap — Policy authority confirmed.

| Task   | Deliverable                 | What you do                                                                             | Size / priority | Status         | Evidence                                                                                                                                                                             |
| ------ | --------------------------- | --------------------------------------------------------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T16.65 | Create profile list         | Show profiles available to the user and whether each can be selected or edited.         | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `features/restrictions/pages/admin-profiles-page.tsx` (`UI11`), `teacher-restrictions-page.tsx` (`UI10`), `restrictions.test.tsx`                    |
| T16.66 | Create profile editor       | Let authorized staff create or change a profile’s name, blocked domains and exceptions. | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `features/restrictions/pages/admin-profile-editor-page.tsx`, `components/archive-profile-dialog.tsx`, `restrictions-api.ts`, `restrictions.test.tsx` |
| T16.67 | Create blocked domain input | Collect the domains a profile should restrict and flag invalid entries.                 | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `components/domain-rule-list-input.tsx`, `policy-rule-validation.ts`, `restrictions.test.tsx`                                                        |
| T16.68 | Create exception input      | Collect domains that must stay reachable as approved exceptions to the profile.         | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `components/domain-rule-list-input.tsx`, `policy-rule-validation.ts`, `restrictions.test.tsx`                                                        |
| T16.69 | Create validation messages  | Show validation feedback next to the affected rule so the user can correct it.          | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `policy-rule-validation.ts`, `domain-rule-list-input.tsx` (client + server `INVALID_POLICY_RULES` per-rule mapping), `restrictions.test.tsx`         |
| T16.70 | Add profile selector        | Let the teacher choose an available restriction profile for the classroom.              | M / Must        | Tested locally | `feat/restriction-profiles-ui`: `components/profile-selector-preview.tsx`, `create-classroom-page.tsx`, `edit-classroom-dialog.tsx`, `restrictions.test.tsx`                         |

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task   | Deliverable               | What you do                                                                                       | Size / priority | Status         | Evidence                                                                                                                                                                                  |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------------- | --------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.93 | Create policy status UI   | Show the teacher whether the requested policy is applying, verified, failed or awaiting recovery. | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `components/policy-status-panel.tsx`, `pages/teacher-restrictions-page.tsx`, `teacher-live-page.tsx`, `policy-status-helpers.ts`, `restrictions.test.tsx` |
| T16.94 | Create failure warning    | Explain a failed enforcement check and indicate which part of classroom operation is affected.    | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `components/policy-status-panel.tsx` (degraded/failed/unresolved banners + safe `Retry check`), `teacher-live-page.tsx`, `restrictions.test.tsx`          |
| T16.95 | Create restoration status | Show restoration progress and whether the previous network behavior has been verified.            | S / Must        | Tested locally | `feat/restriction-profiles-ui`: `classroom-detail-page.tsx` (`UI14` track 2), `components/policy-status-panel.tsx` (baseline match + safe `Retry restore`), `restrictions.test.tsx`       |

## Administration

Prerequisite from the roadmap — Auth and audit schema.

| Task    | Deliverable               | What you do                                                                       | Size / priority | Status         | Evidence                                                                                                                                |
| ------- | ------------------------- | --------------------------------------------------------------------------------- | --------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| T16.108 | Create admin dashboard    | Give administrators an entry page for managing staff, settings and audit records. | S / Must        | Tested locally | `feat/admin-ui`: `features/admin/pages/sys-home-page.tsx` (UI15), `admin-api.ts`, `routes.tsx`, `admin.test.tsx`                        |
| T16.109 | Create staff table        | Show staff identities, assigned roles and account status in a manageable list.    | S / Must        | Tested locally | `feat/admin-ui`: `features/admin/pages/admin-users-page.tsx` (UI24), `admin.test.tsx`                                                   |
| T16.110 | Create staff form         | Collect and validate staff account details for creation or editing.               | S / Must        | Tested locally | `feat/admin-ui`: `pages/staff-create-page.tsx` (UI25), `pages/staff-edit-page.tsx` (UI26), `disable-staff-dialog.tsx`, `admin.test.tsx` |
| T16.111 | Create role assignment UI | Show roles the administrator can assign and submit the selected changes.          | S / Must        | Tested locally | `feat/admin-ui`: `features/admin/pages/staff-edit-page.tsx` (UI27, `TODO(D01)`, `TODO(D14)`), `admin.test.tsx`                          |
| T16.112 | Create audit log UI       | Let authorized staff inspect recorded actions, actors, times and outcomes.        | S / Must        | Tested locally | `feat/admin-ui`: `features/admin/pages/admin-audit-page.tsx` (UI29, `TODO(D13)`), `admin-helpers.ts`, `admin.test.tsx`                  |
| T16.113 | Create settings UI        | Display current settings and report whether submitted changes were saved.         | S / Must        | Tested locally | `feat/admin-ui`: `features/admin/pages/app-settings-page.tsx` (UI28, `TODO(D13)`), `admin.test.tsx`                                     |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task   | Deliverable                       | What you do                                                                                                                   | Size / priority | Status  | Evidence |
| ------ | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T17.10 | Test teacher and admin interfaces | Walk through the teacher and administrator workflows with their respective accounts and record any incorrect access or state. | M / Must        | Planned | —        |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task   | Deliverable          | What you do                                                                              | Size / priority | Status  | Evidence |
| ------ | -------------------- | ---------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T18.02 | Prepare teacher demo | Prepare a teacher walkthrough covering classroom management, admission and broadcasting. | S / Must        | Planned | —        |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

- **Restriction profiles & policy enforcement status UI (T16.65–T16.70, T16.93–T16.95), 25–28 December 2026.** Built on `feat/restriction-profiles-ui` and rebased onto `develop` (`130884a`) against merged PR #61 (`RestrictionProfilesController`), PR #66/#67 (`PolicyEnforcementController`), PR #80 (`T16.63` scope-assigned profile creation, SYS-only write, NET per-scope version approval, TCH approved-only read), and PR #81 (`T16.96`/`T16.97` classroom start/end enforcement & restoration and SYS/NET scope-operation roles). Adds `features/restrictions/` (`pages/`, `components/`, `routes.tsx`, `restrictions-api.ts`, `policy-rule-validation.ts`, `policy-status-helpers.ts`, `restrictions.test.tsx`), enables `/sys/profiles/*`, `/net/profiles/*`, `/net/apply` (`UI16b`), and `/teacher/restrictions`, upgrades classroom profile selection (`T16.70`), and integrates live verification, failure warnings, and teacher/operator restoration retry (`T16.93–T16.95`) into `TeacherRestrictionsPage`, `TeacherLivePage`, `NetApplyPage`, and `ClassroomDetailPage`.
  - **D07 / D24 / D27 pending:** Precedence validation mirrors backend `policy-rule-validator.ts` (`TODO(D07)`); archiving preserves immutable version history (`D24`); state vocabulary follows `PolicyUiStatus` mapped to exact `SKILL.md §4` labels (`TODO(D27)`).
  - **Backend UX note for `SYS` scope picking:** `POST /api/policy-profiles` now requires `scopeIds`, while `GET /api/scopes` currently requires `TCH` and `seed.ts` only grants `teacher` the dev scope. The editor accepts scope UUIDs with validation and handles `403` scope-grant errors clearly until an admin scope-list endpoint is added.
- **Teacher broadcast controls UI (T16.44–T16.47), 25 December 2026.** Merged into `develop` via PR #72 (`484ca7d`), restoring `RealtimeModule` deduplication, `RealtimeServer.notifyBroadcastState`, and `'broadcast:state'` in `packages/shared/src/realtime.ts` (dropped during merge commit `7dc83f0`), and adding `StopBroadcastDialog` (`T16.46`), `BroadcastStatusIndicator` (`T16.47`), `BroadcastControlsBar`, and browser detection on UI07 `ScreenSharePage`.
  - **D08 / D09 pending:** Pause mutes video, screen audio, and mic while keeping the class open (`TODO(D08)`); browser audio warnings follow UI07 `ScreenShare.dc.html` (`TODO(D09)`).
- **Participant management UI (T16.09–T16.13), 22 December 2026.** Merged into `develop` via PR #63 (`1340876`), integrated directly with `@classroomcast/shared`, PR #53, and PR #54.
  - **CR-01 boundary:** Attendance and expected-roster columns from UI08 remain omitted until `CR-01` is approved.
  - **D03 pending:** Block confirmation dialog and footer note explicitly state that guest blocking applies to one browser on one device for this class (`TODO(D03)`).
  - **Cross-module note for backend (`ParticipantDirectoryService.latestMediaAccess`):** Fixed on `develop` in commit `2a5511d` (PR #58).
  - **Upstream dependencies merged on `develop` (`130884a`):** Expected roster & attendance (`CR-01`, PR #74–#76) and Staff administration/audit/settings (PR #82) are now ready for the next Sprint 2 UI branches (`T199` and `T200`).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
