# Sprint 02 implementation record — Mengkong

**29 December 2026 · branch `feat/adguard-classroom-integration`**

This record explains what was built for Mengkong's Sprint 02 work and how the parts fit together. Statuses are in the [Sprint 02 tracker](sprint-02.md); test results are in the [testing record](sprint-02-testing.md); design reasons and limits are in the [technical notes](sprint-02-technical-notes.md).

Nothing here is reviewed or accepted. Teacher-triggered restricted Start is implemented but **disabled** (`RESTRICTED_START_APPROVED` is `false`) until supervisor and NET confirm D04 S0 and S6 ([decision log](../../project-management/decision-log.md)).

## Scope and ownership

| Task                                | Tracker                                | What this branch contributes                                                                                                                                               |
| ----------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T16.82 Affected-client probe        | [Mengkong](sprint-02.md)               | Built: Phase 1 host DNS evidence (D27) and the Phase 2 device probe (API and student browser)                                                                              |
| T16.85 Verify local classroom paths | [Mengkong](sprint-02.md)               | A verification task: no code. Checked in the [connectivity test](../sprint-02-evidence/classroom-connectivity-2026-12-29/README.md)                                        |
| T17.07 Test local connectivity      | [Mengkong](sprint-02.md)               | A test task: no code. First run in the same connectivity test                                                                                                              |
| T18.01 Prepare demo environment     | [Mengkong](sprint-02.md)               | Not started                                                                                                                                                                |
| T16.96 Class start policy gate      | [Nguonhour](../nguonhour/sprint-02.md) | Mengkong's implementation under D04: teacher APPLY, opening gate and Start orchestration. The tracker row and its status belong to Nguonhour.                              |
| T16.97 End restoration              | [Nguonhour](../nguonhour/sprint-02.md) | Mengkong's additions: durable target ownership, operator-assisted recovery, OPEN-class guards and Cancel during Start. The tracker row and its status belong to Nguonhour. |

The AdGuard APPLY, read-back, DNS checks, RESTORE and RECONCILE (T16.74–T16.91) were built by Dyhengmesa on `feat/policy-apply-restore`. This branch builds on them and does not claim them.

## Commits

| Commit    | Change                                                                        |
| --------- | ----------------------------------------------------------------------------- |
| `1e997ea` | Durable AdGuard target ownership (`policy_target_ownership`)                  |
| `de930be` | Each e2e test file runs in its own migrated PostgreSQL schema                 |
| `3e24e94` | Recovery persistence and preflight evidence tables (three migrations)         |
| `ea4dfb0` | Operator-assisted AdGuard recovery                                            |
| `aeae7cd` | Blocked-domain checks require lease-owned rule evidence (D27, T16.82 Phase 1) |
| `21c36bc` | Teacher-started affected-client probe, API (T16.82 Phase 2)                   |
| `f5d96e1` | The probe runs silently in guest browsers (T16.82 Phase 2)                    |
| `795b672` | Merge of `develop` with AdGuard lifecycle safety fixes                        |
| `c956dc5` | Probe fetch fix: the request now reaches DNS                                  |
| `9b63137` | Teacher-triggered restricted Start behind an approval gate (D04)              |
| `9ad795e` | D04 decisions, restricted Start design and LAN procedure                      |
| `58ce779` | Sprint 02 progress and live test evidence                                     |

## How the parts interact

```text
Teacher browser ──HTTPS──► API (NestJS) ──► PostgreSQL   classes, leases, operations, ownership, audit
                            │   │
                            │   ├──► AdGuard Home   management API: rules, read-back, query log
                            │   │                   DNS listener: blocked/allowed checks
                            │   └──► Redis          probe rounds, challenges and results (30 min)
                            │
                            └──Socket.IO──► Student browser ──DNS──► AdGuard Home
                                            (probe request)    (unique ccp-… hostname)
```

- **PostgreSQL** holds everything that must survive a restart: the classroom, the policy lease and its owned changes, each operation, target ownership, recovery attempts and the audit trail.
- **AdGuard Home** is the single shared enforcement target. The API changes only rules it records as owned, reads them back, and reads the query log as evidence.
- **Redis** holds only temporary probe evidence. It never changes a lease, operation or audit record.
- **Socket.IO** sends the probe request only to the selected students' sockets and refreshes the teacher's rooms after Start.

## T16.82 — affected-client probe

### Phase 1: host DNS evidence (D27)

`DnsVerificationService.verifyBlockedDomain` in [`dns-verification.service.ts`](../../../apps/api/src/adapters/adguard/dns-verification.service.ts) no longer passes on a blocking answer alone. `evaluateRuleCorrelation` requires the AdGuard query log to show the checked domain filtered (`FilteredBlackList`) inside the observation window by exactly one custom rule that equals an applied `USER_RULE` of the active lease. Only `RULE_MATCHED` passes. Approved as D27 in the [decision log](../../project-management/decision-log.md).

### Phase 2: device probe

The probe asks real student devices to open a unique hostname under a blocked domain, then decides the result from AdGuard's query log, not from the device's report.

| Step | Where                                                                                                                                                                                                                        | What happens                                                                                                                                                                                                                                                                                                               |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `POST /api/sessions/:id/policy-probe-rounds` → `AffectedClientProbeService.startRound`                                                                                                                                       | The teacher's class must be `OPEN` with a `VERIFIED` or `DEGRADED` lease that applied at least one `\|\|domain^` rule. Up to 10 connected, admitted participants are picked at random (`RealtimeServer.connectedAdmittedParticipants`, re-checked in PostgreSQL). One round at a time per class (`claimRoundLock`, Redis). |
| 2    | `RealtimeServer.requestPolicyProbe`                                                                                                                                                                                          | Sends `policy:probe-requested` only to the selected students' sockets.                                                                                                                                                                                                                                                     |
| 3    | Student browser: [`guest-classroom-page.tsx`](../../../apps/web/src/features/guest/pages/guest-classroom-page.tsx) → `handlePolicyProbeRequest` in [`policy-probe.ts`](../../../apps/web/src/features/guest/policy-probe.ts) | The page asks for a one-time challenge: `POST /api/sessions/:id/policy-probes` → `issueChallenge`. The challenge is issued once per device per round, while the lease still applies the domain.                                                                                                                            |
| 4    | `issueChallenge`                                                                                                                                                                                                             | Returns `https://ccp-<26 random base32 characters>.<blocked domain>/` and a 5-second timeout. The random label identifies the device's query without using its address.                                                                                                                                                    |
| 5    | `runPolicyProbe`                                                                                                                                                                                                             | Opens the address once: `no-cors`, no cookies, no referrer, `redirect: 'follow'`, no navigation. The outcome is `REACHABLE`, `UNREACHABLE`, `TIMED_OUT` or `NOT_RUN`. The student sees nothing.                                                                                                                            |
| 6    | `POST /api/sessions/:id/policy-probes/:probeId/result` → `recordResult`                                                                                                                                                      | Accepted once per challenge. The API reads the AdGuard query log for that exact hostname (`observe`, up to 4 reads 200 ms apart) and evaluates it with `evaluateClientProbeCorrelation` in [`client-probe-correlation.ts`](../../../apps/api/src/adapters/adguard/client-probe-correlation.ts).                            |
| 7    | `classifyAffectedClient`                                                                                                                                                                                                     | Only `OWNED_RULE_FILTERED` with a client report of `UNREACHABLE` or `TIMED_OUT` gives `CONFIRMED_BLOCKED`. A `REACHABLE` report is always a failure (`OPENED_ON_DEVICE`); no AdGuard entry gives `NOT_USING_CLASSROOM_DNS`.                                                                                                |
| 8    | `GET /api/sessions/:id/policy-probe-rounds/latest` → `latestRound`                                                                                                                                                           | Devices appear only as numbers (`Device 1`, …). The result is kept in Redis for 30 minutes ([`affected-client-probe.store.ts`](../../../apps/api/src/modules/policy-enforcement/affected-client-probe.store.ts)).                                                                                                          |

**Defect found and fixed in live testing.** The first version fetched with `mode: 'no-cors'` and `redirect: 'manual'`. Browsers reject that combination before the DNS lookup, so every device was reported as `NOT_USING_CLASSROOM_DNS`. Commit `c956dc5` changed it to `redirect: 'follow'` and added a regression test.

## T16.96 (D04) — teacher-triggered restricted Start

Implemented in [`classroom-management.service.ts`](../../../apps/api/src/modules/classroom/classroom-management.service.ts) and [`policy-operation.service.ts`](../../../apps/api/src/modules/policy-enforcement/policy-operation.service.ts) following the [D04 plan](../../development/d04-teacher-start-plan.md).

1. **`start()`** — for a class with a restriction profile, it refuses with the same 409 as before unless `RESTRICTED_START_APPROVED` is true ([`restricted-start-approval.ts`](../../../apps/api/src/modules/classroom/restricted-start-approval.ts), a code constant set to `false`). When enabled, it hands the class to `startRestricted` after its transaction, so no lock is held during AdGuard calls. A class without a profile starts as before.
2. **`startRestricted` pre-check** — refuses before AdGuard is contacted: class not startable, restrictions already present, the teacher has no active TCH role or scope grant, join code expired, or another class open.
3. **`applyForClassroomStart`** — runs the APPLY as the teacher (S6 option A): TCH role required; the class re-read as `CREATED` and not opened; a profile without a usable verification domain is refused (`POLICY_NOT_VERIFIABLE`, [`profile-verifiability.ts`](../../../apps/api/src/modules/policy-enforcement/profile-verifiability.ts)). The operation ID starts with `class-start-`. Target ownership is held for the whole APPLY, and `restoreIfClassClosed` removes the rules again if the class was cancelled meanwhile.
4. **`openRestrictedClassroom` (opening gate)** — locks scope, classroom and the target in the documented order, then opens the class only if the lease this APPLY verified is still `VERIFIED` for this class, the verification is current, the profile is unchanged, enough lease time is left (`POLICY_OPEN_MIN_LEASE_MINUTES`, default 15, proposed), no other class is open, the join code is valid and the teacher still has access. Otherwise nothing is written and the class stays `CREATED` with its restrictions.
5. **Failure mapping** — `startFailure` reads the recorded operation and lease and returns `ClassroomStartRefusal` with an outcome: `NOT_ATTEMPTED`, `NO_CHANGE`, `OUTCOME_UNCERTAIN`, `NOT_VERIFIED`, `APPLIED_NOT_OPENED` or `RESTORED`. Nothing is retried.
6. **Cancel during Start** — `cancel()` that finds the target owned by a running Start returns `409 NETWORK_RESTORE_PENDING` with `completesAfterStart: true`. When the Start does not open, `settlePendingCancellation` finishes that cancellation through Cancel's own owner-checked restore.
7. **Controller** — `POST /api/sessions/:id/start` refreshes the teacher's realtime rooms afterwards (`RealtimeServer.refreshTeacherRooms`).
8. **Status** — every classroom record carries `restrictionStatus` (`NONE`, `APPLYING`, `VERIFIED`, `NOT_VERIFIED`, `OUTCOME_UNCERTAIN`, `RESTORING`, `RESTORED`), `restorationRequired`, `restrictionsActive` (only for `VERIFIED`) and `requiredAction` (`CANCEL_TO_RESTORE` or `NETWORK_ADMIN_REQUIRED`). Types are in [`packages/shared/src/classroom.ts`](../../../packages/shared/src/classroom.ts).

## T16.97 — End, restoration and recovery

- **End** — `end()` sets the class `ENDING`, closes media and calls `PolicyOperationService.restoreClosingClassroom`, which restores only this class's lease, checks target ownership and verifies the restore. `completeEnd` sets `ENDED` only when media is closed, no lease of the class is active or unresolved, and no cancellation is pending.
- **Durable target ownership** — [`policy-target-ownership.service.ts`](../../../apps/api/src/modules/policy-enforcement/policy-target-ownership.service.ts) records which operation owns the AdGuard target. An error after a write began marks it `UNRESOLVED` (`markUnresolved`), so no later operation writes over an unknown state.
- **Operator-assisted recovery** — for an `UNRESOLVED` target, a network administrator (NET role with a grant for the scope) inspects AdGuard, decides each finding, runs a preflight, executes, verifies and finalizes, with a write fence and supersession (`POST /api/scopes/:scopeId/recovery-attempts…`). An orphaned active target can be taken over (`POST /api/scopes/:scopeId/target-takeover`). Procedure: [operator recovery](../../development/adguard-operator-recovery.md).
- **OPEN-class guards (D04)** — manual restore and a restoring reconcile refuse an `OPEN` class (`CLASSROOM_OPEN`); every recovery step refuses one (`RECOVERY_CLASSROOM_OPEN`). Implemented by `refuseIfLeaseClassroomOpen` in [`classroom-open-guard.ts`](../../../apps/api/src/modules/policy-enforcement/classroom-open-guard.ts).

## T16.85, T17.07 and T18.01

T16.85 and T17.07 are verification tasks with no code; their results are in the [testing record](sprint-02-testing.md). T18.01 (demo environment) has not been started: no runbook, accounts list or device checklist exists yet.
