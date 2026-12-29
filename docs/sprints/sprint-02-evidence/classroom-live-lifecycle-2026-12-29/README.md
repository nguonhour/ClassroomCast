# Live restricted-classroom lifecycle test — 29 December 2026

**Result: PASS for the tested path.** A teacher started a restricted classroom on the development LAN. ClassroomCast applied and verified the classroom's restriction profile on the live AdGuard Home instance and opened the class. A real iPhone joined, and the affected-client probe confirmed that AdGuard blocked it with the lease's own rule. The teacher then ended the class, and the network restore was verified.

This is one development run of the success path. It does not mark any task as Done, which needs review and owner acceptance ([tracker rules](../../README.md#updating-progress)). It is not the formal [D04 LAN acceptance procedure](../../../testing/d04-teacher-start-lan-test.md) `LIVE-D04-START-01`, which still has not been run (see [Limitations](#limitations)).

## Test record

| Field           | Value                                                                                                                                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test ID         | LIVE-CLASSROOM-LIFECYCLE-01                                                                                                                                                                                                                                                                                     |
| Tasks exercised | T16.96 restricted Start (teacher APPLY, verification, opening gate), T16.82 affected-client probe, T16.97 End with restoration                                                                                                                                                                                  |
| Date            | 29 December 2026 (local time, UTC+7). The final screenshot was taken at 13:51:40.                                                                                                                                                                                                                               |
| Build           | `feat/adguard-classroom-integration` at `795b672` **plus uncommitted working-tree changes**: the D04 (B2) teacher Start, a local override of the restricted-Start approval constant (see [Build notes](#build-notes)), and the probe fetch fix (`redirect: 'follow'`).                                          |
| Environment     | ClassroomCast development environment. Teacher browser at `https://classroomcast.test`. AdGuard Home `v1.0.2` as the LAN DNS server. Student device: an iPhone on the same LAN, with manual DNS pointing only to the AdGuard host. LAN addresses are redacted (see [Redaction](#redaction)).                    |
| Scope           | `AdGuard development network (shared single target)`                                                                                                                                                                                                                                                            |
| Profile         | `AdGuard integration test (example.com)`                                                                                                                                                                                                                                                                        |
| Tester          | Mengkong                                                                                                                                                                                                                                                                                                        |
| Reviewer        | Not yet reviewed                                                                                                                                                                                                                                                                                                |
| Defects         | One, found and fixed before the passing probe: the probe fetch combined `mode: 'no-cors'` with `redirect: 'manual'`. Browsers refuse that before any DNS lookup, so earlier probe rounds reported `NOT_USING_CLASSROOM_DNS`. Fixed in `apps/web/src/features/guest/policy-probe.ts` (uncommitted, unit-tested). |

### Identifiers

| Item              | Value                                                                          |
| ----------------- | ------------------------------------------------------------------------------ |
| Classroom         | `GOD hour and sa class coding in ai era`                                       |
| Classroom session | `16052276-8987-4ae0-a893-69cbea58e93f`                                         |
| Policy lease      | `4e15fd31-53ae-475b-bbcd-d0d1bef6a6e6`                                         |
| Probe round       | `92bb107b-f742-4450-a753-afa577fc511f`                                         |
| Probe domain      | `example.com`                                                                  |
| Earlier live run  | [APPLY → VERIFY → RESTORE](../adguard-live-apply-restore-2026-12-29/README.md) |

The same classroom session was used in the earlier operator-run APPLY/RESTORE test that night. That test left it CREATED with its lease restored; this test used a new lease.

## Steps and results

| #   | Stage                                 | Expected                                                                                         | Observed                                                                                                                                                                                                    | Result |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Teacher starts the restricted class   | Backend applies the classroom's pinned profile to the scope                                      | The teacher's Start applied the pinned restriction profile                                                                                                                                                  | PASS   |
| 2   | Policy verification and opening gate  | Lease VERIFIED; class OPEN                                                                       | Policy verification succeeded; lease VERIFIED; classroom OPEN                                                                                                                                               | PASS   |
| 3   | Student joins                         | iPhone can join and be admitted while restrictions are active                                    | The teacher admitted the iPhone                                                                                                                                                                             | PASS   |
| 4   | Affected-client probe (T16.82)        | Selected device's unique `ccp-*` hostname reaches AdGuard, is filtered by the lease's rule; pass | 1 device selected (the iPhone). `CONFIRMED_BLOCKED`, AdGuard observation `OWNED_RULE_FILTERED`, client report `UNREACHABLE`. Counts: 1 confirmed blocked, 0 in every other class. Source `AFFECTED_CLIENT`. | PASS   |
| 5   | Independent network capture (tcpdump) | The iPhone's DNS query for its probe hostname is visible and answered with the block response    | The iPhone queried a unique `ccp-*` hostname under `example.com`. AdGuard received the query from the iPhone's LAN address and answered the A record with `0.0.0.0`.                                        | PASS   |
| 6   | Teacher ends the class (T16.97)       | Class ENDED; screen sharing stopped; join code closed                                            | Class state `ENDED`. UI: "Screen sharing stopped and join code closed." Sharing status `Stopped`.                                                                                                           | PASS   |
| 7   | Network restore                       | Restore completes and is verified, shown separately from class closure                           | UI network status `Restored · verified`; "Prior network rules restored and verified." Shown in its own panel beside the class-closure result. [Screenshot](01-teacher-class-ended-restored.png)             | PASS   |

Steps 1–5 were observed live in the teacher UI, the API's probe round result and the tcpdump output. Of these, only step 7 has a saved artefact.

## Evidence

| Evidence                                                                   | Status                         | Notes                                                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [01-teacher-class-ended-restored.png](01-teacher-class-ended-restored.png) | Saved                          | Final teacher class page: `Class ended`, `Stopped`, `Restored · verified`. SHA-256 `dcc48666818944903aeb229472190c40dc61c5f0c5fd45b7a7ec5ae343c6b512`. Unedited. |
| Probe round result (API)                                                   | Observed, values recorded here | Round, lease, result, observation, client report and counts above. The raw response was not saved.                                                               |
| tcpdump capture                                                            | Observed, summarised here      | No capture file was saved. Not reproduced in full because it contains client addresses.                                                                          |
| Start, admission and End in the teacher UI                                 | Observed                       | No screenshots of these stages were saved.                                                                                                                       |
| Other screenshots from the same day                                        | Not included                   | Taken before the probe fix. One shows the raw AdGuard query log with client addresses and unrelated browsing, so it must not be published.                       |

No database or AdGuard reads were made to document this run. The restore result is ClassroomCast's own verification, as shown in the UI.

## Build notes

- **Restricted Start was enabled by a local, uncommitted override.** `apps/api/src/modules/classroom/restricted-start-approval.ts` provides `useValue: true` in the working tree. The reviewed value is `false` until the decision log records supervisor and NET confirmation of D04 S0 and S6 and NET's acknowledgement of the global AdGuard effect ([decision log](../../../project-management/decision-log.md), [D04 plan](../../../development/d04-teacher-start-plan.md)). The override must be reverted before any commit. This run is not evidence of that approval.
- **The probe passed after the fetch fix.** Earlier rounds the same day returned `NOT_USING_CLASSROOM_DNS` with the client reporting `UNREACHABLE`, and no `ccp-*` query appeared in tcpdump. The cause and fix are recorded under Defects.

## Redaction

- LAN addresses (the iPhone's address and the AdGuard DNS host) are not recorded, following the earlier evidence and the rule against publishing client addresses. The probe hostname's random part is not recorded.
- No credentials, session cookies, tokens or private keys appear in this record or the screenshot. The screenshot shows the classroom session ID in the address bar, which is recorded above anyway.

## Limitations

- **Shared AdGuard target; no isolation.** The `example.com` block applied to every device that used this AdGuard instance while the class was open, not only the class. This test does not show network isolation.
- **Success path only.** Not tested: failed or uncertain APPLY, verification failure (DEGRADED), Cancel during Start, restore failure, recovery, lease expiry, or competing classes. These are covered only by automated tests against a fake AdGuard.
- **One device, one browser.** A single iPhone. No other phone, browser or laptop was probed.
- **Not the formal procedure.** `LIVE-D04-START-01` requires written owner and NET authorization, NET's global-effect acknowledgement, an isolated test LAN, a recorded AdGuard baseline and an independent final baseline check. None of these was recorded for this run. There was no independent post-restore check of AdGuard rules or DNS.
- **Local classroom paths not checked.** Name resolution, controls and media for students while restricted (T16.85, T17.07) were not checked beyond the iPhone joining and being admitted.
- **Uncommitted build.** The run used working-tree changes on a branch that is not pushed. A repeat on a committed build is needed.
