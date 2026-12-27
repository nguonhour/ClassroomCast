# Sprint 02 — Nguonhour

Team representative, backend, authentication and classroom management

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 22 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Participant management

Prerequisite from the roadmap — Admission and media grants.

| Task   | Deliverable             | What you do                                                                                     | Size / priority | Status         | Evidence                                                                                                                                                                                                                                |
| ------ | ----------------------- | ----------------------------------------------------------------------------------------------- | --------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.16 | Emit participant events | Notify authorized clients when a participant joins, disconnects, is removed or becomes blocked. | M / Must        | Tested locally | Shared Socket.IO events in `packages/shared/src/realtime.ts`; API broadcasts in `apps/api/src/modules/realtime/realtime.server.ts`. Join/disconnect and remove/block controller tests passed (2 suites, 6 tests). API typecheck passed. |

## Attendance

Prerequisite from the roadmap — Confirmed attendance rules; admission.

| Task   | Deliverable            | What you do                                                                              | Size / priority | Status         | Evidence                                                                                                                                                                                               |
| ------ | ---------------------- | ---------------------------------------------------------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T16.30 | Audit corrections      | Record the old and new result, who changed it, when and why.                             | M / Must        | Tested locally | The [attendance API test](../../../apps/api/test/jest/attendance/attendance.e2e-spec.ts) verified the saved correction and undo events against PostgreSQL. Targeted run passed (1 passed, 25 skipped). |
| T16.36 | Emit attendance events | Notify authorized screens when attendance changes so the displayed roster stays current. | M / Must        | Tested locally | Attendance HTTP and PostgreSQL test delivered a correction notice to two teacher sockets. Realtime authorization unit test passed.                                                                     |

## Broadcast controls

Prerequisite from the roadmap — Basic broadcast verified.

| Task   | Deliverable                        | What you do                                                                                      | Size / priority | Status         | Evidence                                                                                                                                                                                                       |
| ------ | ---------------------------------- | ------------------------------------------------------------------------------------------------ | --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.53 | Verify authorization during resume | Before restarting publication, check that the caller still has permission and the class is open. | M / Must        | Tested locally | [Broadcast integration suite](../../../apps/api/test/jest/broadcast/broadcast-controls-realtime.e2e-spec.ts) passed all 5 tests, including authorized resume and four denials that preserved the paused state. |

## Restriction profiles

Prerequisite from the roadmap — Policy authority confirmed.

| Task   | Deliverable                 | What you do                                                                     | Size / priority | Status  | Evidence |
| ------ | --------------------------- | ------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T16.63 | Enforce profile permissions | Enforce who may read or change a profile and which network scopes they control. | M / Must        | Implemented | Scoped profile access and version approval are implemented. Restriction profile unit tests passed (45 tests); PostgreSQL integration verification pending. |

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task   | Deliverable                        | What you do                                                                                                   | Size / priority | Status  | Evidence |
| ------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T16.76 | Enforce network scope authority    | Check that the requester is authorized to change policy on the particular portable network.                   | M / Must        | Tested locally | Apply, restore, and reconcile require SYS or NET and an unrevoked grant for the target scope. [Policy enforcement integration test](../../../apps/api/test/jest/policy/policy-enforcement.e2e-spec.ts) passed locally (1 passed, 5 skipped by the T16.76 filter).        |
| T16.92 | Persist unresolved operation state | Save unresolved work so a restart does not erase the need for recovery or release its lease prematurely.      | M / Must        | Tested locally | [Policy enforcement integration suite](../../../apps/api/test/jest/policy/policy-enforcement.e2e-spec.ts) passed all 7 tests. T16.92 verified that interrupted restoration survives startup and the expired lease still blocks a new apply.        |
| T16.96 | Integrate class start policy gate  | Check the required policy readiness conditions during classroom startup before reporting the resulting state. | M / Must        | Tested locally | The full [policy enforcement integration suite](../../../apps/api/test/jest/policy/policy-enforcement.e2e-spec.ts) passed locally (8 passed, none skipped). A restricted class remained closed without a verified, unexpired lease and opened after verification.        |
| T16.97 | Integrate end restoration          | Start restoration during classroom closure and track its outcome separately from media shutdown.              | M / Must        | Tested locally | The [policy enforcement integration suite](../../../apps/api/test/jest/policy/policy-enforcement.e2e-spec.ts) verified that media closure succeeds whether restoration succeeds or leaves the lease unresolved. The policy enforcement and classroom management suites passed all 18 tests.        |

## Administration

Prerequisite from the roadmap — Auth and audit schema.

| Task    | Deliverable                        | What you do                                                                                 | Size / priority | Status  | Evidence |
| ------- | ---------------------------------- | ------------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T16.99  | Implement create staff API         | Let an authorized administrator create a staff account with the permitted role assignments. | S / Must        | Tested locally | The [staff authentication integration suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) verified SYS authorization, permitted role assignments, audit attribution, duplicate rejection, and login for the new account. Both authentication suites passed all 30 tests.        |
| T16.100 | Implement list staff API           | Return staff accounts and their current status to an authorized administrator.              | M / Must        | Tested locally | The [staff suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) verified SYS-only access, status and roles. |
| T16.101 | Implement edit staff API           | Let an authorized administrator update permitted fields on an existing staff account.       | M / Must        | Tested locally | The [staff suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) verified name and email edits, refusals and audit. |
| T16.102 | Implement disable staff API        | Disable a staff account so it can no longer use staff access.                               | M / Must        | Tested locally | The [staff suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) verified sign-out, blocked sign-in, self-disable refusal and audit. |
| T16.103 | Enforce authorized role assignment | Check each requested role assignment against the administrator’s actual authority.          | M / Must        | Tested locally | The [staff suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) verified TCH/NET changes, SYS refusal, non-SYS denial and history. |
| T16.105 | Implement audit service            | Write consistent audit records for important staff, classroom and policy actions.           | M / Must        | Tested locally | One [audit writer](../../../apps/api/src/modules/audit/audit.service.ts) for all events; API unit and integration suites passed. |
| T16.106 | Implement audit list API           | Return audit records within the requesting user’s permitted scope.                          | M / Must        | Tested locally | The [audit list suite](../../../apps/api/test/jest/audit/audit-log.e2e-spec.ts) verified SYS, teacher and NET scopes, paging and refusals. |
| T16.107 | Implement settings API             | Let authorized administrators read and update supported settings with validation.           | M / Must        | Tested locally | The [settings suite](../../../apps/api/test/jest/settings/settings.e2e-spec.ts) verified SYS-only access, validation, saving and audit. |
| T16.114 | Test privilege escalation denial   | Verify the server refuses a request to grant a role outside the caller’s authority.         | M / Must        | Tested locally | The [privilege escalation suite](../../../apps/api/test/jest/administration/privilege-escalation.e2e-spec.ts) verified refusals and unchanged roles. |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task   | Deliverable                          | What you do                                                                                                | Size / priority | Status  | Evidence |
| ------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T17.08 | Test lease conflict and closure race | Try competing policy operations while a class closes and verify only the lease holder changes the network. | M / Must        | Planned | —        |
| T17.09 | Test unauthorized role assignment    | Attempt an out-of-scope role change and verify the target account keeps its original permissions.          | M / Must        | Tested locally | The [privilege escalation suite](../../../apps/api/test/jest/administration/privilege-escalation.e2e-spec.ts) verified refusals and unchanged roles. |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task   | Deliverable        | What you do                                                                           | Size / priority | Status  | Evidence |
| ------ | ------------------ | ------------------------------------------------------------------------------------- | --------------- | ------- | -------- |
| T18.03 | Prepare guest demo | Prepare a guest walkthrough from entering the code to receiving the teacher’s stream. | S / Must        | Planned | —        |
| T18.07 | Record feedback    | Record reviewer comments and turn actionable feedback into assigned follow-up items.  | S / Must        | Planned | —        |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
