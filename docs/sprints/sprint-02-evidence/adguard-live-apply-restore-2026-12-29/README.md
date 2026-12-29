# Live AdGuard APPLY → VERIFY → RESTORE test — 29 December 2026

**Result: PASS.** A restriction profile was applied to the live local AdGuard Home instance through the ClassroomCast API, verified, and restored. Restoration was confirmed independently of the API: AdGuard returned to its exact baseline and the target ownership was released.

This is a single local development run. It is evidence for the tasks below; it does not mark any task as Done, which needs review and owner acceptance ([tracker rules](../../README.md#updating-progress)).

## Test record

| Field           | Value                                                                                                                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test ID         | LIVE-ADGUARD-APPLY-RESTORE-01                                                                                                                                                                                                                                                         |
| Tasks exercised | T16.75 health check, T16.78 baseline read, T16.80 apply, T16.81 read-back, T16.83 blocked-domain check, T16.84 allowed-exception check, T16.86 operation status, T16.88 restore, T16.89 restoration check                                                                             |
| Build           | `feat/adguard-classroom-integration` at `795b672` (merge of `develop` with the lifecycle safety fixes); API started after that commit, working tree clean                                                                                                                             |
| Environment     | Local development host. AdGuard Home `v1.0.2` in Docker (management API on loopback), blocking mode `default`, query log on, protection and filtering on. PostgreSQL 17.12 with all 13 migrations applied. DNS checks sent to the AdGuard DNS listener on the LAN (address redacted). |
| Operator        | `netadmin` (NET role, active grant on the AdGuard scope)                                                                                                                                                                                                                              |
| Tester          | Mengkong                                                                                                                                                                                                                                                                              |
| Time (UTC)      | APPLY 2026-12-28 17:50:09–17:50:10; RESTORE 17:50:26 (29 December 2026, 00:50 local time, UTC+7)                                                                                                                                                                                      |
| Reviewer        | Not yet reviewed                                                                                                                                                                                                                                                                      |
| Defects         | None in the tested flow. Observations are listed below.                                                                                                                                                                                                                               |

### Identifiers

| Item                       | Value                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------ |
| Scope                      | `44405954-114d-4d6d-a49e-b9991cf651f9` (ADGUARD_HOME, shared single target)          |
| Classroom                  | `16052276-8987-4ae0-a893-69cbea58e93f` (CREATED throughout)                          |
| Profile / version          | `b4c25d21-610b-4db8-93d4-903cb88c971b` / `d770031e-ee5c-4474-883a-222a664110f2` (v1) |
| Policy content             | `ALLOW_ALL`; block `example.com`; allow `example.org`                                |
| Lease                      | `2397a2b5-92cd-4442-9408-3be5d4293984`                                               |
| APPLY operation ID / row   | `live-apply-20261229-01` / `1dee0d26-7280-478d-ac0f-f6f93e3d5c68`                    |
| RESTORE operation ID / row | `live-restore-20261229-01` / `1e70991b-b94c-483c-87cc-6693cee8de0b`                  |

## Preconditions

Prepared on the same night with the project owner's authorization:

1. The development database was backed up (outside the repository).
2. The four `develop` migrations from the merge were applied with `prisma migrate deploy`.
3. One `policy_profile_scopes` row linked the existing test profile to the AdGuard scope. It was inserted by SQL because no API links an existing profile to a scope (observation 2).
4. `netadmin` approved version 1 for the scope through `POST /api/policy-profiles/:id/scopes/:scopeId/versions/:versionId/approve` (HTTP 204).

Pre-flight checks: no target ownership row, no active or unresolved lease, no PENDING policy operation, no open recovery attempt, and no other classroom OPEN or ENDING. AdGuard had 0 user rules and 0 blocked services. `example.com`, `example.org` and `iana.org` resolved normally.

## Steps, expected and observed results

| #   | Step                                                                                                                                                                 | Expected                                                                                                             | Observed                                                                                                                                                                                                                        | Result              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | `POST /api/scopes/:scopeId/policy-operations` with the classroom, `live-apply-20261229-01`, `blockedVerifyDomain` `example.com`, `allowedVerifyDomain` `example.org` | HTTP 200; operation COMPLETED; lease VERIFIED                                                                        | HTTP 200 in 0.83 s. Operation COMPLETED, verified VERIFIED; lease VERIFIED. Baseline captured with 0 user rules and 0 blocked services. Both owned rules `applied: true`. [01](01-apply-response.json)                          | PASS                |
| 2   | Read-back                                                                                                                                                            | Owned rules present, baseline intact, no outside additions                                                           | `passed: true`; nothing missing, remaining or added                                                                                                                                                                             | PASS                |
| 3   | Blocked-domain check                                                                                                                                                 | `example.com` blocked and attributed to the lease's own rule                                                         | Answer `0.0.0.0`, `ruleCorrelation: RULE_MATCHED`                                                                                                                                                                               | PASS                |
| 4   | Allowed-exception check                                                                                                                                              | `example.org` resolves                                                                                               | Public answers returned, `passed: true`                                                                                                                                                                                         | PASS                |
| 5   | `GET` operation status and scope status                                                                                                                              | Same state as the APPLY response; scope VERIFIED, not unresolved                                                     | Operation status identical to the APPLY response (same SHA-256). Scope `uiStatus` VERIFIED, `unresolved: false`. [02](02-apply-operation-status.json), [03](03-scope-status-during.json)                                        | PASS                |
| 6   | Independent check while applied: AdGuard user rules (read directly), DNS, database                                                                                   | Exactly `                                                                                                            |                                                                                                                                                                                                                                 | example.com^`and`@@ |     | example.org^`; `example.com`blocked;`example.org`and`iana.org` unaffected; ownership released after APPLY | User rules exactly `[' |     | example.com^', '@@ |     | example.org^']`, 0 blocked services. DNS: `example.com` `0.0.0.0`; `example.org`normal;`iana.org` normal. Database: lease VERIFIED, 0 ownership rows, classroom CREATED. | PASS |
| 7   | `POST /api/scopes/:scopeId/restore` with the lease ID and `live-restore-20261229-01`                                                                                 | HTTP 200; operation COMPLETED; lease RESTORED; baseline matched                                                      | HTTP 200 in 0.57 s. Operation COMPLETED, verified VERIFIED; lease RESTORED; `restoreBaselineMatched: true`; both owned rules `applied: false`; `example.com` resolves again. [04](04-restore-response.json)                     | PASS                |
| 8   | `GET` operation status and scope status                                                                                                                              | Same state as the RESTORE response; scope RESTORED                                                                   | Operation status identical to the RESTORE response (same SHA-256). Scope `uiStatus` RESTORED, `restored: true`, `unresolved: false`. [05](05-restore-operation-status.json), [06](06-scope-status-after.json)                   | PASS                |
| 9   | Independent final check: AdGuard, DNS, database                                                                                                                      | 0 user rules, 0 blocked services; all three domains normal; ownership released; no active lease or PENDING operation | 0 user rules, 0 blocked services, protection and filtering on. DNS normal for all three domains, the same answers as before the test. 0 ownership rows, 0 active or unresolved leases, 0 PENDING operations; classroom CREATED. | PASS                |

Audit events for the two operations: `CAPTURE_BASELINE_SNAPSHOT`, `VERIFY_POLICY` and `VERIFY_POLICY_RESTORATION`, all `CONFIRMED`.

Independent checks (rows 6 and 9) were made outside the API: AdGuard was read with management `GET` requests only, DNS with direct queries to the AdGuard DNS listener, and the database with read-only queries. They are recorded here, not as separate files.

## Evidence files

The six files are the API responses, unchanged except for redaction.

| File                                                                 | Content                    | SHA-256 (redacted file)                                            |
| -------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------ |
| [01-apply-response.json](01-apply-response.json)                     | APPLY response             | `2dbbbfb07213920952647762741c2450bb4800eeb52f3c82097cdaf6d21d8bd3` |
| [02-apply-operation-status.json](02-apply-operation-status.json)     | APPLY operation status     | `2dbbbfb07213920952647762741c2450bb4800eeb52f3c82097cdaf6d21d8bd3` |
| [03-scope-status-during.json](03-scope-status-during.json)           | Scope status while applied | `caa08a82a0164fe77554c7b104ed4523179c7b0812e054f624c62c4568de238a` |
| [04-restore-response.json](04-restore-response.json)                 | RESTORE response           | `5cb129b936b5f44abcdb9b53f2d38f07e9e30b07653f53a730b9ae25ed2f4b99` |
| [05-restore-operation-status.json](05-restore-operation-status.json) | RESTORE operation status   | `5cb129b936b5f44abcdb9b53f2d38f07e9e30b07653f53a730b9ae25ed2f4b99` |
| [06-scope-status-after.json](06-scope-status-after.json)             | Scope status after restore | `e859fce490744bfe6abcaccb5a1c7ed6e95623c0963c527005ac8e3d74119d2c` |

**Redaction.** The LAN subnet in `networkSelector` and `externalOperationReference` is replaced with `<redacted-lan-subnet>` (14 values). No other field changed. The responses contained no credentials, session cookies, tokens or client addresses. The IP addresses that remain are public DNS answers for `example.com` and `example.org` and the `0.0.0.0` blocking answer. The session used for the test was signed out and its cookie deleted.

## Observations

1. **Origin rejected.** The running API refused `Origin: http://localhost:5173` (the configured `WEB_ORIGIN`) with 403. The test used `http://localhost:4000`, the development origin the guard also accepts. Not investigated; the running process may have been started with different settings.
2. **No API links an existing profile to a scope.** Scope assignments are made only when a profile is created, so the existing test profile needed one SQL row after the migrations (precondition 3).
3. **Profile approval writes no audit event.** The approval in precondition 4 left no audit record.

## Not covered

- Failure paths: failed or ambiguous writes, reconciliation (T16.90, T16.91), lease conflicts (T16.98) and recovery.
- Student devices and the affected-client probe (T16.82); DNS was checked from the host only.
- Lease expiry, and APPLY with a classroom that is open or closing.
- A repeat run, or a run on another machine.
