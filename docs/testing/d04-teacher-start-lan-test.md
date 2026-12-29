# D04 restricted Start: LAN acceptance procedure

**Status:** Prepared, not run. Test ID `LIVE-D04-START-01`. Two informal success-path runs on 29 December 2026 are recorded separately ([live lifecycle test](../sprints/sprint-02-evidence/classroom-live-lifecycle-2026-12-29/README.md), [live connectivity test](../sprints/sprint-02-evidence/classroom-connectivity-2026-12-29/README.md)); they did not meet this procedure's authorization and baseline requirements.

This procedure checks the D04 (B2) lifecycle end to end on a real AdGuard Home instance and a real student device: create, Start (APPLY, verify, open), run, End (restore, verify, end). It is the live acceptance step 10 of the [D04 implementation plan](../development/d04-teacher-start-plan.md). The automated evidence is the `classroom-teacher-start`, `classroom-opening-gate` and `affected-client-probe-fake-adguard` e2e suites ([testing guide](README.md#policy-postgresql-integration-tests)).

## 1. Authorization and environment

Do not run any step without all of these:

1. **Written authorization** for this run from the project owner and NET, naming the date, the host and the AdGuard instance. Running it changes live DNS filtering.
2. **NET's acknowledgement of the global effect.** AdGuard Home rules apply to every device that uses that instance for DNS, not only the class. `networkSelector` does not isolate anything. Use an isolated test LAN whose AdGuard instance serves only the test devices.
3. **How restricted Start is enabled for the run.** Teacher-triggered APPLY is disabled in code (`RESTRICTED_START_APPROVED` is `false` in `apps/api/src/modules/classroom/restricted-start-approval.ts`) until the decision log records supervisor and NET confirmation of S0 and S6. Either:
   - the approvals are recorded and the reviewed change that enables it is on the build under test; or
   - the authorization in item 1 explicitly allows a **local, uncommitted** change of that constant to `true` for this run only. Revert it after the run, confirm `git diff` shows nothing for that file, and record both in the test record.
4. A development database that may be changed, backed up outside the repository before the run. Never a production database.
5. No credentials, session cookies, client addresses, LAN addresses or raw query-log entries in any note or evidence file. Never copy or share the development CA's private key (`rootCA-key.pem`); install only the public CA certificate on the student device, as [development HTTPS](../development/development-https.md) describes.

## 2. Roles

| Role           | Who                                                     | Does                                                                              |
| -------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Teacher        | A `TCH` account with an active grant on the test scope  | Creates, starts and ends the class; runs the probe round                          |
| NET            | A `NET` account with an active grant on the test scope  | Approves the profile version; makes the read-only checks; stops the run if needed |
| Student device | A phone or laptop on the test LAN using AdGuard for DNS | Joins the class; opens the test domains                                           |
| Recorder       | Anyone                                                  | Fills in the test record (section 6)                                              |

## 3. Preconditions

Check and record each one before step 1. Stop if any fails.

| #   | Check                                                                                                                                                                                        | How                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| P1  | Build: the commit under test, API restarted after it, working tree clean except the item 3 change if used                                                                                    | `git log -1`, `git status`                                                               |
| P2  | All migrations applied                                                                                                                                                                       | `pnpm --filter @classroomcast/api exec prisma migrate status`                            |
| P3  | AdGuard healthy: protection and filtering on, query log on                                                                                                                                   | `GET /api/enforcement/health` as NET; AdGuard management `GET` only                      |
| P4  | **Baseline recorded**: the AdGuard user rules and blocked services, and DNS answers for the blocked test domain, the allowed test domain and a control domain, from the student device's DNS | AdGuard management `GET`; DNS queries to the AdGuard listener                            |
| P5  | Target free: no target ownership row, no active or unresolved lease, no PENDING policy operation, no open recovery attempt, no other classroom `OPEN` or `ENDING`                            | Read-only database queries                                                               |
| P6  | Profile: `ALLOW_ALL`, at least one blocked domain (for example `example.com`), optionally one allowed domain; assigned to the test scope; its latest version approved for the scope by NET   | `POST /api/policy-profiles/:id/scopes/:scopeId/versions/:versionId/approve` as NET (204) |
| P7  | The teacher's account and grant are active; the student device's browser trusts the development CA and uses AdGuard for DNS                                                                  | Sign-in; device network settings                                                         |

Use domains that are safe to block on the test LAN. Do not use a domain the network relies on.

## 4. Steps

| #   | Action                                                                                                                       | Expected                                                                                                                                                                                                                                        | Evidence                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1   | Teacher creates a classroom on the test scope with the test profile                                                          | Class `CREATED`; `restrictionStatus` `NONE`. AdGuard unchanged: user rules and blocked services equal the P4 baseline                                                                                                                           | Create response; AdGuard read              |
| 2   | Teacher presses **Start class** (`POST /api/sessions/:id/start`, empty body)                                                 | HTTP 200; class `OPEN`; `networkState` `VERIFIED`; `restrictionStatus` `VERIFIED`; `restrictionsActive: true`. One APPLY operation whose ID starts `class-start-`; audit `VERIFY_POLICY` `CONFIRMED` and `START_CLASSROOM`, both by the teacher | Start response; read-only database queries |
| 3   | NET checks AdGuard and DNS independently                                                                                     | User rules equal the baseline plus exactly the profile's rules; the blocked domain gets the blocking answer; the allowed and control domains resolve as in P4. No target ownership row                                                          | AdGuard read; DNS queries                  |
| 4   | Student device joins with the join code; the teacher admits it; the device opens the blocked domain, then the control domain | The blocked domain does not load (blocked or unreachable); the control domain loads                                                                                                                                                             | Tester notes (no screenshots of addresses) |
| 5   | Teacher runs an affected-client probe round                                                                                  | Round `COMPLETE`; the device's result `CONFIRMED_BLOCKED`. No lease, operation, ownership or audit row changes                                                                                                                                  | Round summary (counts only)                |
| 6   | Optional negative check: NET calls `POST /api/scopes/:scopeId/restore`                                                       | HTTP 409 `CLASSROOM_OPEN`; AdGuard unchanged                                                                                                                                                                                                    | Response; AdGuard read                     |
| 7   | Teacher presses **End class**                                                                                                | HTTP 200; class `ENDED` only after the restore is verified; `restrictionStatus` `RESTORED`; `restorationRequired: false`                                                                                                                        | End response                               |
| 8   | NET checks AdGuard, DNS and the database                                                                                     | User rules and blocked services exactly equal the P4 baseline; DNS answers as in P4; no ownership row, no active or unresolved lease, no PENDING operation                                                                                      | AdGuard read; DNS; read-only queries       |
| 9   | Student device opens the blocked domain and the control domain again                                                         | Both load. If the blocked domain still fails, clear the browser and system DNS cache (or wait for the TTL) before judging; record which was needed                                                                                              | Tester notes                               |

## 5. Stop rules

- **Start returns `RESTRICTION_OUTCOME_UNCERTAIN`, or End or Cancel leaves the class `ENDING`:** stop. Do not retry Start, End or Cancel, and do not edit AdGuard by hand. NET follows the [operator recovery procedure](../development/adguard-operator-recovery.md).
- **Start returns `CLASSROOM_OPEN_REFUSED` or `RESTRICTION_VERIFICATION_FAILED`:** the class stays `CREATED` and the restrictions may still be on. The teacher presses **Cancel**; continue only after step 8's checks pass.
- **Anything else unexpected:** stop, record it, and restore only through the API or the recovery procedure.

## 6. Test record

Record under `docs/sprints/` in the format of the [earlier live APPLY and RESTORE record](../sprints/sprint-02-evidence/adguard-live-apply-restore-2026-12-29/README.md): build, environment (addresses redacted), people, times (UTC), identifiers (classroom, lease, operation IDs), the result of each step, observations and defects. Redact the LAN subnet in `networkSelector` and `externalOperationReference`. A PASS is evidence for review; it does not mark a task as Done.

After the run: revert the item 3 change if it was used, confirm the working tree, and sign the test session out.
