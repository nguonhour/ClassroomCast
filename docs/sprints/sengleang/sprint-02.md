# Sprint 02 — Sengleang

Database, REST APIs, admission and attendance

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 30 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

All 30 individual tasks are built (27 December 2026). Participant management and the policy tables are merged. The rest are tested locally; attendance, the profile rules check and the settings table are on `feat/t16-25-29-attendance` and still need review.

## Participant management

Prerequisite from the roadmap — Admission and media grants.

| Task   | Deliverable                    | What you do                                                                               | Size / priority | Status | Evidence                                                               |
| ------ | ------------------------------ | ----------------------------------------------------------------------------------------- | --------------- | ------ | ---------------------------------------------------------------------- |
| T16.01 | Implement participant list API | Return the participants in the selected classroom to a teacher authorized to manage them. | M / Must        | Done   | Merged in [PR #53](https://github.com/nguonhour/ClassroomCast/pull/53) |
| T16.02 | Implement detail API           | Return one participant’s identity and current classroom status to an authorized caller.   | M / Must        | Done   | Merged in [PR #53](https://github.com/nguonhour/ClassroomCast/pull/53) |
| T16.03 | Implement remove API           | Let the teacher remove a participant and end their current classroom access.              | M / Must        | Done   | Merged in [PR #53](https://github.com/nguonhour/ClassroomCast/pull/53) |
| T16.04 | Implement block API            | Let the teacher block a participant from joining this classroom again.                    | M / Must        | Done   | Merged in [PR #53](https://github.com/nguonhour/ClassroomCast/pull/53) |
| T16.05 | Enforce class-scoped block     | Apply the block to the affected class whenever that guest tries to join or reconnect.     | M / Must        | Done   | Merged in [PR #53](https://github.com/nguonhour/ClassroomCast/pull/53) |

## Attendance

Prerequisite from the roadmap — Confirmed attendance rules; admission.

| Task   | Deliverable                                | What you do                                                                                                  | Size / priority | Status         | Evidence                                                                                                                                                                               |
| ------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.18 | Create expected_roster table               | Store the students expected in a classroom and the references used to match them.                            | S / Must        | Tested locally | [constraints.test.sql](../../../apps/api/prisma/tests/constraints.test.sql)                                                                                                            |
| T16.19 | Create attendance_records table            | Keep attendance outcomes and the timestamps or corrections that explain each result.                         | S / Must        | Tested locally | [constraints.test.sql](../../../apps/api/prisma/tests/constraints.test.sql)                                                                                                            |
| T16.20 | Implement roster list API                  | Return the expected roster for a classroom to its authorized teacher.                                        | M / Must        | Tested locally | [expected-roster.e2e-spec.ts](../../../apps/api/test/jest/roster/expected-roster.e2e-spec.ts)                                                                                          |
| T16.21 | Implement add entry                        | Let the teacher add one expected student to a classroom roster.                                              | M / Must        | Tested locally | [expected-roster.e2e-spec.ts](../../../apps/api/test/jest/roster/expected-roster.e2e-spec.ts)                                                                                          |
| T16.22 | Implement edit entry                       | Let the teacher correct an existing roster entry while retaining its identity.                               | M / Must        | Tested locally | [expected-roster.e2e-spec.ts](../../../apps/api/test/jest/roster/expected-roster.e2e-spec.ts)                                                                                          |
| T16.23 | Implement remove entry                     | Remove an eligible roster entry under the agreed rules for existing attendance records.                      | M / Must        | Tested locally | [expected-roster.e2e-spec.ts](../../../apps/api/test/jest/roster/expected-roster.e2e-spec.ts)                                                                                          |
| T16.24 | Implement CSV import                       | Read roster entries from a CSV file and report invalid rows to the importer.                                 | M / Must        | Tested locally | [expected-roster.e2e-spec.ts](../../../apps/api/test/jest/roster/expected-roster.e2e-spec.ts)                                                                                          |
| T16.25 | Implement roster matching                  | Associate a joining guest with an expected student using the agreed matching and teacher-verification rules. | M / Must        | Tested locally | [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                                                                                                |
| T16.26 | Implement present classification           | Classify a matched student as present when the agreed qualifying time is within the on-time window.          | M / Must        | Tested locally | [attendance-rules.spec.ts](../../../apps/api/src/modules/attendance/attendance-rules.spec.ts), [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts) |
| T16.27 | Implement late classification              | Classify a matched student as late when their qualifying time exceeds the agreed threshold.                  | M / Must        | Tested locally | [attendance-rules.spec.ts](../../../apps/api/src/modules/attendance/attendance-rules.spec.ts), [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts) |
| T16.28 | Implement absent finalization              | When attendance is finalized, mark eligible unmatched expected students absent.                              | M / Must        | Tested locally | [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                                                                                                |
| T16.29 | Implement teacher correction               | Let an authorized teacher correct an attendance result and supply the reason.                                | M / Must        | Tested locally | [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                                                                                                |
| T16.37 | Test threshold and unmatched guests        | Check the exact late boundary and verify an unmatched guest does not silently count for another student.     | M / Must        | Tested locally | [attendance-rules.spec.ts](../../../apps/api/src/modules/attendance/attendance-rules.spec.ts), [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts) |
| T16.38 | Test duplicate attendance and finalization | Repeat a join or finalization and verify each expected student retains a single consistent result.           | M / Must        | Tested locally | [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                                                                                                |

## Restriction profiles

Prerequisite from the roadmap — Policy authority confirmed.

| Task   | Deliverable                    | What you do                                                                                    | Size / priority | Status         | Evidence                                                                                                                                                                             |
| ------ | ------------------------------ | ---------------------------------------------------------------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T16.55 | Finalize profile schema        | Confirm how restriction profiles and their versions are stored and referenced by classrooms.   | M / Must        | Tested locally | [constraints.test.sql](../../../apps/api/prisma/tests/constraints.test.sql), [restriction-profiles.e2e-spec.ts](../../../apps/api/test/jest/policy/restriction-profiles.e2e-spec.ts) |
| T16.56 | Create restriction_rules table | Store each domain rule with its profile and whether it blocks a domain or allows an exception. | S / Must        | Tested locally | No separate table (D34); [constraints.test.sql](../../../apps/api/prisma/tests/constraints.test.sql)                                                                                 |

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task   | Deliverable                            | What you do                                                                                                | Size / priority | Status         | Evidence                                                                                                    |
| ------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------- | -------------- | ----------------------------------------------------------------------------------------------------------- |
| T16.72 | Create policy_leases table             | Record which classroom operation holds the right to change DNS policy on a network scope.                  | S / Must        | Done           | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758)                      |
| T16.73 | Create policy_operations table         | Store apply, verify, restore and recovery operations with their current state and outcome.                 | S / Must        | Done           | **Implemented** · [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758)                      |
| T16.77 | Implement exclusive lease              | Grant only one active policy lease per scope so two classes cannot overwrite each other’s changes.         | M / Must        | Tested locally | [policy-lease-snapshots.e2e-spec.ts](../../../apps/api/test/jest/policy/policy-lease-snapshots.e2e-spec.ts) |
| T16.79 | Persist baseline and desired snapshots | Save the original settings and intended settings so changes can be compared and recovered after a restart. | M / Must        | Tested locally | [policy-lease-snapshots.e2e-spec.ts](../../../apps/api/test/jest/policy/policy-lease-snapshots.e2e-spec.ts) |
| T16.87 | Persist owned changes                  | Record which settings this classroom actually changed so cleanup can target those settings.                | M / Must        | Tested locally | [policy-lease-snapshots.e2e-spec.ts](../../../apps/api/test/jest/policy/policy-lease-snapshots.e2e-spec.ts) |

## Administration

Prerequisite from the roadmap — Auth and audit schema.

| Task    | Deliverable           | What you do                                                                | Size / priority | Status         | Evidence                                                                    |
| ------- | --------------------- | -------------------------------------------------------------------------- | --------------- | -------------- | --------------------------------------------------------------------------- |
| T16.104 | Create settings table | Store supported application settings so changes survive a service restart. | S / Must        | Tested locally | [constraints.test.sql](../../../apps/api/prisma/tests/constraints.test.sql) |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task   | Deliverable                | What you do                                                                                                         | Size / priority | Status         | Evidence                                                                                                   |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| T17.01 | Test roster and attendance | Run a roster through guest matching, classification and finalization and compare the results with the agreed rules. | M / Must        | Tested locally | [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                    |
| T17.02 | Test admission regression  | Repeat the main guest join, approval and rejection scenarios after integrating Sprint 2 changes.                    | M / Must        | Tested locally | [admission-regression.e2e-spec.ts](../../../apps/api/test/jest/admission/admission-regression.e2e-spec.ts) |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task   | Deliverable             | What you do                                                                                    | Size / priority | Status         | Evidence                                                           |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------ |
| T18.05 | Prepare attendance demo | Use sample roster and guest data to demonstrate matching, attendance outcomes and corrections. | S / Must        | Tested locally | [attendance-demo.ts](../../../apps/api/scripts/attendance-demo.ts) |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

- **Participant management (T16.01–T16.05), 17 December 2026.** List, detail, remove and block are in [PR #53](https://github.com/nguonhour/ClassroomCast/pull/53) (`feat/participant-management`), merged on 20 December 2026. To demonstrate them, run `pnpm --filter @classroomcast/api demo:participants` with the API running ([script](../../../apps/api/scripts/participant-management-demo.ts)). Design: [participant management API](../../superpowers/specs/2026-12-17-participant-management-design.md).
  - **D03 still pending.** A block covers one browser in one class. Clearing browser data or using another device makes a new request the teacher can decline, as the UI08 copy says. Marked `TODO(D03)`.
  - **Media revocation.** Remove and block already ask LiveKit to disconnect the student and record the result as a class operation. Dyhengmesa's T16.06–T16.08 should add retries and stream verification on top of this, not a second revoke path.
  - **Open sockets.** The existing realtime recheck closes a removed or blocked student's open socket within about 30 seconds, and reconnecting is refused. Closing it immediately belongs with Nguonhour's T16.16.
  - **What `ENDED` means.** LiveKit confirmed the student was disconnected (or was not in the room). It does not invalidate a subscribe token already issued, so a modified client could rejoin until that token expires (300 seconds by default). Detecting such a rejoin belongs with T16.06–T16.08; short-lived tokens are the backstop D23 describes.
  - **Unresolved operations.** Nothing retries an `UNRESOLVED` remove or block automatically, or one left in progress if the API stopped mid-way. Both show as `UNRESOLVED` in the participant list until the teacher's `POST .../media/revoke` (T16.06–T16.08) is confirmed.
  - **Vocabulary (D27).** `REMOVE_PARTICIPANT`/`BLOCK_PARTICIPANT`, the audit outcome `REQUESTED`, and the `NO_MEDIA` marker (stored in `externalOperationReference` because no field says "nothing to revoke") are provisional until D27 is settled.
  - **Auto-admit classes.** A removed student who asks again is let straight back in when the class admits automatically, so Block is the teacher's real tool there. This follows the existing join rules (D02); UI08 copy may want to say so.
  - **Not in scope.** Unblock (shown on UI08) is not a Sprint 02 task.
- **Admission regression (T17.02), 20 December 2026.** 7 new tests repeat the guest join, approval and rejection journeys over HTTP after participant management (#53) and media revocation (#54) were merged. LiveKit room control is replaced in these tests. Run them again once attendance is integrated; the task stays open until then.
  - **Found and fixed: the list kept saying `UNRESOLVED`.** After an `UNRESOLVED` removal, a later `POST .../media/revoke` (T16.06–T16.08) that was `CONFIRMED` still left `mediaAccess: UNRESOLVED` in the participant list. The list, and the check a block makes before asking LiveKit again, now also read `REVOKE_PARTICIPANT_MEDIA`. 2 more tests cover this.
- **Policy tables (T16.72, T16.73), checked 20 December 2026.** `policy_leases` and `policy_operations` were created by the first migration ([PR #8](https://github.com/nguonhour/ClassroomCast/pull/8)). Their columns, types, required fields and foreign keys match the [physical design](../../database/postgresql-physical-design.md).
  - **Checked against the local database.** Apply, verify, restore and recover operations can be stored. The database refuses a repeated `operationId` on one lease, a negative retry count, an operation without a lease, and deleting a lease that has operations. The 6 existing policy database tests pass; they save both tables but use a simulated DNS target.
  - **Not enforced yet: one active lease per scope.** The database accepts a second active lease on the same scope. The rule belongs to T16.77, and its index needs the lease state names (D27).
  - **Not enforced yet: state names.** `lease_state` and `result_state` accept any text until D27 is settled.
  - **For T16.77: the lease's scope.** The database accepts a lease on a different scope from the one its classroom uses (D30), so the lease code must check that they match.
- **Lease and saved settings (T16.77, T16.79, T16.87), 25 December 2026.** The main code arrived with Dyhengmesa's policy work ([PR #66](https://github.com/nguonhour/ClassroomCast/pull/66)). 8 new database tests check it against the [saved settings format](../../superpowers/specs/2026-12-20-policy-snapshot-format-design.md): competing applies, an unresolved scope, separate scopes, saving before the first write, recovery by a new API process, and owned changes. AdGuard Home is simulated in these tests.
  - **Found and fixed: the previous class's rules saved as original settings.** If one class's restore finished while the next class was reading AdGuard, the old rules were saved as the network's own, and the new class showed `VERIFIED` with one of its sites not blocked. The apply now stops with `409 SCOPE_CHANGED_DURING_APPLY` before writing anything, and trying again works.
  - **Found and fixed: our rules left behind after a repeated apply.** Repeating an apply with the same operation ID could leave a rule saved as `applied: false` while it was active, and restore skips those. A repeat now sends the saved changes and sets `applied` back to `null` first.
  - **Open: apply and restore can overlap.** Both were reproduced on 25 December 2026 and are not fixed. A restore during a running apply reports `RESTORED`, then the apply writes its rules and sets the lease to `VERIFIED`. Repeating an old apply after a failed restore also puts the restrictions back. The team must decide whether restore waits, is refused or cancels the apply, and when an `APPLYING` lease counts as abandoned. This fits the shared T16.98.
  - **Still application-only.** The database itself still accepts two active leases on one scope until D27 settles the state names.
- **Expected roster (T16.18–T16.24), 26 December 2026.** CR-01 items 1–5 are approved as [D32](../../project-management/decision-log.md). The tables and the roster API are on `feat/t16-18-24-expected-roster`, tested against the local database. API details: [API design](../../architecture/05-api-design.md#expected-roster-t1620t1624).
  - **Removing keeps the record.** The entry is marked removed. Its attendance record stays and its reference can be used again.
  - **For Sengkea (T16.31, T16.32).** UI21 tells teachers to save as "CSV (Comma delimited)". In Excel that can replace Khmer letters with `?`. The copy should say "CSV UTF-8".
- **Attendance (T16.25–T16.29, T16.37, T16.38, T17.01, T18.05), 27 December 2026.** Matching, Present, Late, Absent, finalising and corrections work over the API on `feat/t16-25-29-attendance`, tested against the local database. Rules and routes: [API design](../../architecture/05-api-design.md#attendance-t1625t1629). To demonstrate them, run `pnpm --filter @classroomcast/api demo:attendance` with the API running.
  - **Decided: finalising locks the roster.** Adding, editing, removing and importing return `409 ATTENDANCE_FINALISED`. Matches and corrections stay possible. The V1.0 prototype still allows roster changes then.
  - **Full class.** 150 students joining at the same moment were all let in and marked in about 0.7 seconds, against 0.4 seconds without a roster (one local run of each pair, services called directly).
  - **T17.02.** The admission regression tests pass again with attendance integrated.
  - **For Sengkea (T16.33–T16.35, UI12).** The attendance screens can use the API now. The join form does not send `studentReference` yet, so until it has that field, students are matched by name only.
  - **For Nguonhour (T16.36).** No attendance event is sent yet. Attendance can change when a student is let in, the roster changes, the teacher matches or corrects, or attendance is finalised.
  - **Gap: no undo for a match.** The prototype has none either. A teacher who matches the wrong guest can correct the result, but the real guest stays unmatched.
  - **Gap: correction history.** Audit events have no field for the student or the reason, so a replaced or undone correction loses its reason. This needs a schema change.
- **Restriction rules (T16.55, T16.56), 27 December 2026.** Decided as [D34](../../project-management/decision-log.md): rules stay inside each immutable profile version, so there is no `restriction_rules` table. The database now refuses a new version without a default mode, a blocked list and an allowed list. An existing test shows that an edit leaves the old version, and the lease using it, unchanged.
  - **Still open.** Which rule wins, and how subdomains match (D07).
  - **For Dyhengmesa.** Four policy test fixtures stored other shapes and now use the real one. One profile test failed at random when other files ran beside it, because it counted every profile; it now counts only its own.
- **Settings table (T16.104), 27 December 2026.** Decided as D33: one row with the default seats (60), default admission (teacher approval) and whether to ask for a student number (off). The database refuses a second row and values out of range.
  - **For Nguonhour (T16.107).** The settings API can use the table now. Nothing reads it yet, so new classes do not use the defaults.
  - **Not included.** Sign-out time and password length from UI28: D22 fixes sessions at eight hours.
  - **Gap: per-class choice.** UI28 lets a teacher turn off the student number question for one class. No field stores that.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
