# Sprint 03 — Sengleang

Database, REST APIs, admission and attendance

**Planned window** · 28 December 2026–13 January 2027  
**Team goal** · Demonstrate recovery, diagnostics and reporting in the integrated MVP.  
**Assignments** · 13 individual and 8 shared. [Shared checklist](../README.md#shared-sprint-03)

## Current position

Started 29 December 2026. All search and report tasks (T21.01–T21.06) and the reconnection tasks (T20.04–T20.06) are built and tested locally. The other tasks are planned.

## Reconnection

Prerequisite from the roadmap — Admission and media controls.

| Task   | Deliverable                   | What you do                                                                                    | Size / priority | Status         | Evidence                                                                                   |
| ------ | ----------------------------- | ---------------------------------------------------------------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------------------------------ |
| T20.04 | Revalidate session and seat   | Check that the returning participant still has a valid session and a seat in the active class. | M / Must        | Tested locally | [reconnection.e2e-spec.ts](../../../apps/api/test/jest/admission/reconnection.e2e-spec.ts) |
| T20.05 | Preserve participant identity | Reconnect the guest to the original participant record so they appear once in the roster.      | M / Must        | Tested locally | [reconnection.e2e-spec.ts](../../../apps/api/test/jest/admission/reconnection.e2e-spec.ts) |
| T20.06 | Prevent duplicate attendance  | Keep the original attendance record and qualifying time when the same guest reconnects.        | M / Must        | Tested locally | [reconnection.e2e-spec.ts](../../../apps/api/test/jest/admission/reconnection.e2e-spec.ts) |

## Diagnostics and recovery

Prerequisite from the roadmap — Durable policy and media states.

| Task   | Deliverable                    | What you do                                                                 | Size / priority | Status  | Evidence |
| ------ | ------------------------------ | --------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T20.16 | Create diagnostic_events table | Store service failures, checks and recovery outcomes with their timestamps. | S / Must        | Planned | —        |

## Closure and emergency

Prerequisite from the roadmap — Basic safe closure; recovery.

| Task   | Deliverable                    | What you do                                                                             | Size / priority | Status  | Evidence |
| ------ | ------------------------------ | --------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T20.43 | Finalize attendance at closure | Finalize the classroom’s attendance records once according to the agreed closure rules. | M / Must        | Planned | —        |

## Search and reports

Prerequisite from the roadmap — Classroom and attendance data.

| Task   | Deliverable                      | What you do                                                                                | Size / priority | Status         | Evidence                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------ | --------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T21.01 | Implement classroom search       | Let users find classrooms by supported criteria within the set they may access.            | M / Should      | Tested locally | [classroom-management.e2e-spec.ts](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts)                                                                                                                                                                                                                                                                        |
| T21.02 | Implement participant search     | Find matching participants within the caller’s authorized classroom scope.                 | M / Should      | Tested locally | [participant-directory.e2e-spec.ts](../../../apps/api/test/jest/admission/participant-directory.e2e-spec.ts)                                                                                                                                                                                                                                                                      |
| T21.03 | Implement pagination             | Return large result sets in bounded pages so users can browse reliably.                    | M / Must        | Tested locally | [page.spec.ts](../../../apps/api/src/common/pagination/page.spec.ts), [classroom-management.e2e-spec.ts](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts), [participant-directory.e2e-spec.ts](../../../apps/api/test/jest/admission/participant-directory.e2e-spec.ts), [list-pages.test.ts](../../../apps/web/src/features/classroom/list-pages.test.ts) |
| T21.04 | Implement attendance summary API | Return the expected, present, late, pending and absent totals for an authorized classroom. | M / Must        | Tested locally | [attendance-report.spec.ts](../../../apps/api/src/modules/attendance/attendance-report.spec.ts), [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                                                                                                                                                                                          |
| T21.05 | Implement attendance CSV export  | Generate a CSV of the classroom’s permitted attendance records for download.               | M / Must        | Tested locally | [attendance-report.spec.ts](../../../apps/api/src/modules/attendance/attendance-report.spec.ts), [attendance.e2e-spec.ts](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts)                                                                                                                                                                                          |
| T21.06 | Implement classroom summary API  | Return classroom details and outcomes together for the end-of-class summary.               | M / Must        | Tested locally | [classroom-management.e2e-spec.ts](../../../apps/api/test/jest/classroom/classroom-management.e2e-spec.ts)                                                                                                                                                                                                                                                                        |

## Polish and hardening

Prerequisite from the roadmap — Integrated MVP.

| Task   | Deliverable                 | What you do                                                                                        | Size / priority | Status  | Evidence |
| ------ | --------------------------- | -------------------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T21.29 | Review database constraints | Check that constraints preserve valid relationships and prevent duplicate or inconsistent records. | S / Must        | Planned | —        |
| T21.31 | Optimize database queries   | Measure slow database operations and improve the queries or indexes responsible for them.          | M / Should      | Planned | —        |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

- **Reconnection (T20.04–T20.06), 1 January 2027.** A returning student uses the existing session exchange (`POST /api/sessions/:id/participant-session`). Rules: [API design](../../architecture/05-api-design.md#student-reconnection-t2004t2006).
  - **Found and fixed: a new session for an ended class.** An admitted student could still get a session after the class ended, although video access was refused. The API now answers `409 CLASS_ENDED` and clears the session cookie.
  - **Already worked, now tested.** The same browser returns to the same participant and seat, and its attendance record does not change.
  - **For Nguonhour (T20.03, T20.07).** Build the reconnect API on this exchange, not a second path. It already refuses ended classes and removed or blocked students. Removed and blocked both answer `NOT_ADMITTED`; `GET /api/sessions/:id/admission` says which.
  - **D03 still pending.** A student who cleared browser data or changed device counts as a new student.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
