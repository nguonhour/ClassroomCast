# Sprint 02 testing record — Mengkong

**29 December 2026 · branch `feat/adguard-classroom-integration`**

Automated results and three live development runs for Mengkong's Sprint 02 work. What was built is in the [implementation record](sprint-02-implementation.md). Statuses are in the [Sprint 02 tracker](sprint-02.md).

Nothing here is reviewed or accepted. The live runs were single development runs on a shared AdGuard target with one student device. The formal isolated-LAN procedure [`LIVE-D04-START-01`](../../testing/d04-teacher-start-lan-test.md) has **not** been run.

## Automated results

| Run                                      | Command                                                                   | Result                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| API unit, at `9b63137`                   | `pnpm --filter @classroomcast/api test`                                   | 50 suites, 589 passed                                                        |
| API e2e, at `9b63137`                    | `POLICY_E2E_ALLOW_SCHEMA_DDL=1 pnpm test:e2e --runInBand` (in `apps/api`) | 47 suites, 661 passed                                                        |
| Web, at `c956dc5`                        | `pnpm --filter @classroomcast/web test`                                   | 9 files, 101 passed                                                          |
| API unit, `develop` merge (uncommitted)  | as above                                                                  | 52 suites, 614 passed                                                        |
| API e2e, `develop` merge (uncommitted)   | as above                                                                  | 47 suites, 670 passed                                                        |
| Web, `develop` merge (uncommitted)       | as above                                                                  | 13 files: 108 passed, 16 failed — the same 16 fail on `origin/develop` alone |
| Lint, API and shared typecheck, Prettier | `pnpm lint`, `pnpm typecheck`, `prettier --check`                         | Pass. The web typecheck has 108 errors, identical to `origin/develop` alone  |

Each e2e file runs in its own PostgreSQL schema built with `prisma migrate deploy`, so the e2e runs also apply the full migration history in order. AdGuard is replaced by a fake server in all automated tests.

**Baseline web failures from `develop`.** `origin/develop` at `57c30eb` fails 16 web tests (admin and attendance UI) and 108 web typecheck errors, because its pages use translation keys (`en.admin`, `en.attendance`) that are missing from `en.ts`. The merge does not change those files. They belong to the owners of those pages.

### Suites for Mengkong's work

| Area                                  | Suites                                                                                                                                                                                                                  | Tests                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Probe classification and evidence     | Unit: `affected-client-probe.service.spec`, `client-probe-correlation.spec`                                                                                                                                             | 38 + 52                          |
| Blocked-domain evidence (D27)         | Unit: `dns-verification.service.spec`                                                                                                                                                                                   | 81                               |
| Probe in the browser                  | Web: `policy-probe.test.ts`, including the `redirect: 'follow'` regression test                                                                                                                                         | 10                               |
| Probe end to end (fake AdGuard)       | E2E: `affected-client-probe-fake-adguard`                                                                                                                                                                               | 13                               |
| Restricted Start, Cancel during Start | E2E: `classroom-teacher-start`                                                                                                                                                                                          | 34                               |
| Opening gate and OPEN-class guards    | E2E: `classroom-opening-gate`                                                                                                                                                                                           | 18                               |
| Profile verifiability                 | Unit: `profile-verifiability.spec`                                                                                                                                                                                      | 7                                |
| Target ownership and recovery         | Unit: `policy-target-ownership.service.spec`; E2E: `policy-target-takeover`, `policy-shared-target-recovery`, `policy-recovery-*` (persistence, migration, ownership, execution, verification, finalization, hardening) | 4 unit; e2e counts not split out |

**What they prove.** With a fake AdGuard server and real PostgreSQL: the probe passes only on owned-rule query-log evidence; restricted Start opens only on its own verified lease and refuses otherwise without retrying; Cancel during Start is finished by the Start; a Start racing a Cancel ends either `OPEN` with the rule present or `ENDED` with it removed; uncertain writes leave the target `UNRESOLVED`; recovery and manual restore refuse an `OPEN` class. **What they do not prove:** behaviour of the real AdGuard Home, real DNS caching, or real browsers other than through mocks.

## Live development runs

All three ran on 29 December 2026 against the live AdGuard Home `v1.0.2` on the development LAN. Each record states its build and redaction.

| Test ID                          | Record                                                                                                | What ran                                                                                     | Result |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| `LIVE-ADGUARD-APPLY-RESTORE-01`  | [APPLY → VERIFY → RESTORE](../sprint-02-evidence/adguard-live-apply-restore-2026-12-29/README.md)     | Operator APPLY and RESTORE through the API; independent AdGuard, DNS and database checks     | PASS   |
| `LIVE-CLASSROOM-LIFECYCLE-01`    | [Restricted-classroom lifecycle](../sprint-02-evidence/classroom-live-lifecycle-2026-12-29/README.md) | Teacher Start → APPLY → verify → OPEN; device probe on one iPhone; End → restore verified    | PASS   |
| `LIVE-CLASSROOM-CONNECTIVITY-01` | [Classroom connectivity](../sprint-02-evidence/classroom-connectivity-2026-12-29/README.md)           | One iPhone joined a restricted class: screen and audio, restriction, Block, End, restoration | PASS   |

**Build note.** Both classroom runs used an uncommitted working tree with `RESTRICTED_START_APPROVED` set to `true` locally. It was reverted to `false` after each run and never committed. These runs are not evidence of the S0/S6 approval.

### Affected-client probe (T16.82)

| Round                       | Result                                                                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before the fetch fix        | `NOT_USING_CLASSROOM_DNS`, client `UNREACHABLE`; no `ccp-*` query in tcpdump. Cause: `no-cors` with `redirect: 'manual'` is refused by the browser before DNS. Fixed in `c956dc5`. |
| After the fix (`92bb107b…`) | 1 device selected (iPhone). `CONFIRMED_BLOCKED`, AdGuard `OWNED_RULE_FILTERED`, client `UNREACHABLE`; tcpdump showed the `ccp-*` query from the iPhone answered `0.0.0.0`          |

**Proves:** on one iPhone using the classroom DNS, the probe's unique hostname reached AdGuard and was filtered by the lease's own rule. **Does not prove:** other devices, browsers or operating systems; several devices in one round; a device that bypasses AdGuard being reported correctly in a live run.

### Classroom connectivity and lifecycle (T16.85, T17.07, T16.96, T16.97)

| Check                                                     | Lifecycle run            | Connectivity run                              |
| --------------------------------------------------------- | ------------------------ | --------------------------------------------- |
| Restricted Start opens with `Restrictions verified`       | PASS                     | PASS                                          |
| Student device joins and is admitted                      | PASS                     | PASS                                          |
| `classroomcast.test` loads on the device while restricted | PASS (by joining)        | PASS (by joining)                             |
| Teacher screen and microphone audio received              | Not checked              | PASS                                          |
| `example.com` blocked on the device                       | PASS (probe and tcpdump) | PASS (browser)                                |
| Participant list, Block                                   | Not checked              | PASS                                          |
| End: class `ENDED`, restore verified                      | PASS (screenshot)        | PASS (End observed; restore status not saved) |
| `example.com` reachable again after End                   | Not checked              | PASS (browser)                                |

**Proves:** the success path of restricted Start and End works with the real AdGuard for one iPhone on a home Wi-Fi network, and that name resolution, joining, media and Block keep working while restricted. **Does not prove:** several students at once, other browsers, failure or recovery paths on real AdGuard, isolation from other devices on the network, or behaviour on a committed build.

## Remaining acceptance criteria

| Task   | Implemented | Automated tests | Live tested                      | Reviewed / accepted | Remaining                                                                                                                                                      |
| ------ | ----------- | --------------- | -------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.82 | Yes         | Pass            | One iPhone                       | No                  | Review; a round with several devices and browsers                                                                                                              |
| T16.85 | n/a         | n/a             | One iPhone                       | No                  | Remove, Reject, Replace code, a blocked student reconnecting, a second browser, a DNS capture for the local name                                               |
| T17.07 | n/a         | n/a             | One iPhone                       | No                  | Several clients at once, student-side controls, a committed build                                                                                              |
| T18.01 | No          | n/a             | No                               | No                  | Demo runbook, accounts, network and device checklist                                                                                                           |
| T16.96 | Yes (D04)   | Pass            | Two runs with the local override | No                  | Supervisor and NET approval of S0/S6 and NET acknowledgement of the shared target; the formal `LIVE-D04-START-01`; Nguonhour's review of the classroom changes |
| T16.97 | Yes         | Pass            | Success path only                | No                  | Restore failure and recovery on real AdGuard; Nguonhour's review                                                                                               |
