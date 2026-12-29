# D04 teacher-triggered start: implementation plan

**Status:** Revision 2, 29 December 2026, accepted by the project owner as the working implementation specification. The product owner approved S0 (the B2 workflow) and selected S6 option A on 29 December 2026; supervisor and NET confirmation of both is pending. Steps 1–9 are done and tested with the fake AdGuard server (section 11); step 10, live acceptance, is not, but teacher-triggered APPLY is **not enabled**: `POST /api/sessions/:id/start` still refuses a classroom with a restriction profile (`TODO(D04 S0, S6)`). Section 10.1 lists where the implementation differs from this plan.

Decision: [D04 class policy trigger](../project-management/decision-log.md) (section 7). Open follow-ups: [open questions](../project-management/open-questions.md), rows S0–S8.

Labels used in this plan:

- **Approved**: a product-owner decision (the D04 items, or the owner's plan-review direction of 29 December 2026).
- **Existing**: behaviour on `feat/adguard-classroom-integration` today.
- **Proposed**: a design choice made by this plan. It needs review but no product decision.
- **Proposed default**: a value or behaviour this plan assumes while an open question is unanswered. It is not a decision.
- **Blocked**: work that must not start until the named question is answered.

## 1. Scope

In scope: the API for teacher-triggered APPLY, verify and open; the opening gate; guards that stop manual RESTORE, restoring RECONCILE and operator recovery from removing an `OPEN` classroom's restrictions; lease expiry for open classes; the teacher-facing contract when opening fails; shared contracts; tests; documentation.

Out of scope: building the UI05 screen (a later task; this plan only fixes its contract and copy for review); "Start without restrictions" after a failed check (D05, pending); several classes sharing one target (D06/D07, interim rule unchanged); any schema change or new database state (Approved requirement).

## 2. Workflow

A teacher presses **Start class** on a classroom with a pinned restriction profile. Every step runs in the API; the request has no body.

| Step | What happens                                                                                                                                                      | Class     | Lease                  | Target owner        |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------------------- | ------------------- |
| 1    | **Pre-check** under the scope and class locks: teacher owns the class, class `CREATED` and never opened, join code valid, profile ACTIVE with an approved version | `CREATED` | none                   | none                |
| 2    | **Verifiability check** (section 6): the profile must have a usable behavioural verification domain, or Start is refused                                          | `CREATED` | none                   | none                |
| 3    | **APPLY** through the existing owner-checked path, with the teacher as actor. Lease acquisition refuses before any AdGuard write if the target is busy            | `CREATED` | `APPLYING`             | held by this APPLY  |
| 4    | **Verify**: AdGuard read-back, then the DNS check (D27 evidence rule, `RULE_MATCHED` only)                                                                        | `CREATED` | `VERIFIED`             | released            |
| 5    | **Open** through the opening gate (section 5), in one transaction                                                                                                 | `OPEN`    | `VERIFIED`             | none                |
| 6    | Teacher shares; the T16.82 probe may run (Existing)                                                                                                               | `OPEN`    | `VERIFIED`/`DEGRADED`  | none                |
| 7    | **End**: class `ENDING`, owner-checked RESTORE with verification (Existing, T16.97)                                                                               | `ENDING`  | `RESTORING`→`RESTORED` | held during RESTORE |
| 8    | `ENDED` only after the restore is verified (Existing)                                                                                                             | `ENDED`   | `RESTORED`             | none                |

"Starting" is not a class state. A `CREATED` class whose lease is `APPLYING` is starting. The existing `networkState` on the classroom record (derived from the lease) shows it.

## 3. Authorization contract for teacher-triggered APPLY

**S6:** the product owner selected option A (section 3.3) on 29 December 2026. **Blocked on supervisor and NET confirmation:** the teacher APPLY entry point (implementation step 4) must not be enabled until both are recorded in the decision log.

### 3.1 What changes

Existing: a teacher's active `UserScopeGrant` lets the teacher see the scope, create classes on it and pick a profile approved for it. Through Cancel and End, it already lets the teacher's actions restore **their own closing class's** lease, an AdGuard write limited to returning the network to its saved baseline. A teacher cannot start an APPLY: manual APPLY is `SYS`/`NET` only.

After B2, the same grant would also let a teacher's Start **add** restrictions to AdGuard. That widens what the grant means, so it is written down here and is not assumed.

### 3.2 Proposed contract

A teacher-triggered APPLY happens only when **all** of these hold, re-checked inside the lease-acquisition transaction:

1. The actor holds an active `TCH` role on an active account, re-checked under lock with `FOR SHARE`, as recovery already does for `NET`.
2. The actor owns the classroom, and the classroom is `CREATED` and never opened.
3. The actor holds an active, unrevoked grant on **the classroom's** scope. No other scope is accepted.
4. The profile is the one pinned to the classroom, it is ACTIVE, and its latest version is **approved for that scope by NET**. NET approval of a version for a scope is what lets teachers apply it there.
5. The profile is verifiable (section 6).

What the teacher can't do:

- choose the profile, version, scope, check domains, lease expiry or operation ID: the request has no body, and the server reads them all from the classroom row;
- reach manual APPLY, RESTORE, RECONCILE, takeover or recovery: those stay `SYS`/`NET` only, and their controllers are unchanged;
- apply anything to a class they don't own, or to a class that has already opened or closed.

The teacher path is a separate service method, `PolicyOperationService.applyForClassroomStart(teacherId, classroomSessionId)`, which the policy controller can't reach. It reuses the existing APPLY internals (`applyOwned` inside `ownership.run` and `restoreIfClassClosed`). The SYS/NET `applyPolicy` entry point is unchanged (Approved requirement). The PolicyOperation records the teacher as actor (Existing column).

### 3.3 Alternatives for S6

- **A, selected by the product owner (supervisor and NET confirmation pending):** the contract above. NET's approval of a profile version for a scope is the control. No schema change.
- **B:** a separate per-teacher permission to start restricted classes. The grant has no permission field, so this needs a schema change request and is not part of this plan.
- **C:** only NET applies, and the teacher opens. This was rejected by the D04 decision (B2).

### 3.4 Readiness of existing code (reviewed 29 December 2026)

Already enforced by existing code, and reused by step 4:

- Grant on the class's scope: lease acquisition re-checks the actor's unrevoked grant under the scope lock (`lockAndAuthorizeScope`); APPLY refuses a class on another scope (`CLASSROOM_NOT_FOUND`); the opening gate re-checks the grant in its `updateMany`.
- Pinned profile: APPLY reads the profile from the classroom row and refuses any other (`POLICY_PROFILE_MISMATCH`); the class's profile can't be changed while a lease is active (`POLICY_LEASE_ACTIVE`).
- Approved version: APPLY uses the latest version of an ACTIVE profile approved for the scope (`INVALID_POLICY_PROFILE` otherwise); only NET can approve a version for a scope; the gate re-checks it (`PROFILE_CHANGED`).
- No profile or AdGuard access for teachers: profile create, edit and archive are SYS only; approval is NET only; manual APPLY, RESTORE, RECONCILE, takeover and recovery are SYS/NET only. Teachers can only read profiles.
- Ownership and target locks: unchanged. Lease acquisition, the gate and Start keep the scope → classroom → target lock order.

Not yet enforced on the APPLY path, so step 4 must add them (the rules are already in section 3.2; no new permission logic is needed):

1. Rule 1: lease acquisition re-checks only the `NET` role (`requireRole: 'NET'`). The teacher path must re-check `TCH` the same way, inside the lease-acquisition transaction. Today only the gate re-checks `TCH`, which is after the AdGuard write.
2. Rule 2: APPLY does not check who owns the class (the SYS/NET path does not need to). The teacher path must lock the class by owner and require `CREATED` and never opened.
3. "What the teacher can't do": the existing APPLY input accepts `operationId`, `expiresAt` and the check domains. The teacher path must not pass any of them except the server-generated operation ID.
4. Rule 5: APPLY falls back to read-back only when there is no blocked domain. The teacher path must call `behaviouralVerificationDomain` and refuse with `POLICY_NOT_VERIFIABLE` before any write.

## 4. Guards: no removal of an OPEN classroom's restrictions

**Approved** (D04 item 9 and the owner's plan review): manual RESTORE, a restoring RECONCILE and operator recovery must not remove restrictions that belong to an `OPEN` classroom.

### 4.1 Where the guards go

| Path                                                                       | Guard (Proposed)                                                                                                                                                              | Refusal                       |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Manual `POST /scopes/:scopeId/restore` (`restoreScopePolicy`, non-closing) | In the lease transaction, after the scope lock: read the lease's classroom with `FOR SHARE`; refuse if `OPEN`. Covers an explicit `leaseId` and the default active-lease case | `409 CLASSROOM_OPEN`          |
| `POST /scopes/:scopeId/reconcile` (`reconcileOwned`)                       | Same place, after choosing the flow: refuse when the flow is `RECONCILE_RESTORE` and the class is `OPEN`. A `RECONCILE_APPLY` (which adds restrictions back) stays allowed    | `409 CLASSROOM_OPEN`          |
| Recovery initiation (`policy-recovery.service.ts`)                         | After the scope lock, read the attempt lease's classroom with `FOR SHARE`; refuse if `OPEN`, before the recovery owner is acquired                                            | `409 RECOVERY_CLASSROOM_OPEN` |
| Recovery preflight, execution, verification, write fence, supersession     | Re-check in each transaction, before any AdGuard call or decision is saved (defence in depth)                                                                                 | `409 RECOVERY_CLASSROOM_OPEN` |
| Recovery finalization                                                      | Re-check before the lease is marked `RESTORED`                                                                                                                                | `409 RECOVERY_CLASSROOM_OPEN` |
| Target takeover                                                            | Already refuses `CREATED` and `OPEN` (Existing, B1)                                                                                                                           | Existing codes                |
| Cancel / End closing restore                                               | Already limited to `ENDING`/`ENDED` (Existing)                                                                                                                                | n/a                           |

Each refusal is audited with the existing rejection events of that path (for example `RECOVERY_EXECUTION_REJECTED`). No new audit action name is needed. The guards check the classroom row only, so they need no new field.

### 4.2 Lock behaviour

- **Order** follows the existing rule: ownership row, then scope, then classroom, then the target advisory lock. Each guard reads the classroom **after** the scope lock its path already takes, so no new lock order is introduced.
- **A class can't become OPEN after the guard has passed.** All three paths hold the target ownership row while they work (`ownership.run`, or the recovery owner). The opening gate refuses while any ownership row exists (`TARGET_OWNED`), and it runs under the same scope lock. Only one active lease can exist on the target, so the gate and the guarded path work on the same lease's scope and are serialized by that scope lock. The classroom `FOR SHARE` read also conflicts with the gate's `FOR UPDATE` on the class.
- **States only move forward.** `OPEN` goes only to `ENDING`, never back to `CREATED`, so a class seen as `ENDING` or `ENDED` can't reopen.

### 4.3 An OPEN class with an UNRESOLVED lease

This can happen if a `RECONCILE_APPLY` on an open class becomes uncertain, or if the API stops during one. Recovery is then refused while the class is open, and the class keeps running with restrictions in an unknown state. The teacher has to **End** the class: it becomes `ENDING`, End's restore attempt finds the target `UNRESOLVED`, and the class stays `ENDING` (Existing, item 7). Recovery can then proceed, and takeover is allowed for `ENDING` (B1).

Two gaps follow:

- Whether this is acceptable, or the teacher must be pushed to end the class, is open (S7).
- The existing `networkState` maps `UNRESOLVED` to `RESTORE_FAILED`, which is the wrong label for an open class whose APPLY is uncertain. The label is part of S5.

## 5. Opening gate (T16.96, rebuilt)

Runs in one transaction under the scope lock, the class lock and the target advisory lock. Every condition must hold. Otherwise the class stays `CREATED` and Start returns `CLASSROOM_OPEN_REFUSED` with one of these reasons:

| Condition                                                                                                                | `reason`                                    |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Class `CREATED`, `openedAt` null                                                                                         | `CLASSROOM_STATE_CHANGED`                   |
| No `policy_target_ownership` row                                                                                         | `TARGET_OWNED`                              |
| Exactly one active lease on the target; it belongs to this class; state `VERIFIED`                                       | `LEASE_NOT_VERIFIED`                        |
| Its latest operation is the APPLY started by **this** Start (same operation ID), `COMPLETED`, verified, `verifiedAt` set | `VERIFICATION_NOT_CURRENT`                  |
| Lease version is the latest approved version of the class's ACTIVE profile                                               | `PROFILE_CHANGED`                           |
| Lease `expiresAt` at least the minimum ahead (section 8; value is a Proposed default)                                    | `LEASE_EXPIRING`                            |
| No other class `OPEN` or `ENDING`                                                                                        | `OTHER_CLASSROOM_OPEN`                      |
| Join code still valid; teacher's role and scope grant still active                                                       | `JOIN_CODE_EXPIRED` / `SCOPE_ACCESS_DENIED` |

On success: `classroomState = 'OPEN'`, `openedAt` set, `START_CLASSROOM` audited once (Existing action name).

## 6. Profiles without a usable verification domain

**Approved** (owner's plan review): profiles without a usable behavioural verification domain are **unsupported for restricted Start** until an explicit verification strategy is approved (S4).

Existing: APPLY passes on read-back alone when a profile has no blocked domain (`blockedCheck === null` counts as passed). That meets the manual operator path's current behaviour, but not D04 item 3.

Proposed definition of "usable", checked before any AdGuard write:

- the profile's default mode is `ALLOW_ALL`; and
- its compiled version has at least one blocked domain, used as the check domain (the existing default is the first one).

Refused with `409 POLICY_NOT_VERIFIABLE` before any write:

- `BLOCK_ALL` profiles, because there is no defined domain to prove blocked;
- profiles that only block services, or only list allowed domains.

The check also runs inside the APPLY transaction, so a version that changes in the meantime can't slip through.

The manual SYS/NET APPLY path is not changed. Whether it should also refuse such profiles is S8.

## 7. Teacher-facing behaviour when APPLY succeeds but opening fails

**Approved:** the class stays `CREATED` until Cancel restores the restrictions (item 6), and the teacher must clearly understand that the restrictions are still on and that Cancel removes them (owner's plan review).

### 7.1 API contract (Proposed)

`409` body (types in `packages/shared`):

```json
{
  "code": "CLASSROOM_OPEN_REFUSED",
  "reason": "JOIN_CODE_EXPIRED",
  "classroomState": "CREATED",
  "networkState": "VERIFIED",
  "restrictionsActive": true,
  "requiredAction": "CANCEL_TO_RESTORE"
}
```

`restrictionsActive` and `requiredAction` are response fields, not stored state. They are derived from the class's lease: `true` / `CANCEL_TO_RESTORE` whenever a `CREATED` class has a `VERIFIED` or `DEGRADED` lease. The same two fields appear in `GET /api/sessions/:id` and in the teacher's class list, so the warning survives a reload, a lost response or another device. Verification failure (`RESTRICTION_VERIFICATION_FAILED`, lease `DEGRADED`) carries the same fields.

### 7.2 Teacher screen (Proposed copy, needs UX approval under S5)

The screen keeps the class, sharing and network results separate, uses the SKILL §4 labels, and puts every string in a translation file.

- **Status row:** class "Created — not started"; network "Restrictions verified" (from `VERIFIED`) or "Check failed" (from `DEGRADED`).
- **Danger panel**, shown whenever `restrictionsActive` is true for a class that hasn't started:
  - Title: "The class didn't start, but website restrictions are still on."
  - Body: "Every device on this network is still restricted. To remove the restrictions, cancel this class. Starting again is not available." followed by the reason in plain words, for example "The joining code expired before the class could open."
  - Primary action: **"Cancel class and remove restrictions"**. It calls the existing Cancel; the screen then shows "Restoring…", then "Restored · verified", or "Restore failed" if the restore is unresolved (Existing behaviour, item 7).
  - No "Start again" button while S1 is open. No "Start without restrictions" (D05).
- The same panel appears on the teacher's home screen and in the class list for any class in this state, until it is cancelled.

### 7.3 Other failures (Proposed)

- **Uncertain outcome** (`RESTRICTION_OUTCOME_UNCERTAIN`): "The class didn't start. We can't confirm what changed on the network. A network administrator must check it before anything else is done." Cancel is still offered; it keeps the class "Ending" until recovery completes.
- **Refused before any write** (pre-check, busy target, not verifiable): "The class didn't start. Nothing was changed on the network." followed by the reason.

## 8. Lease expiry while a class is open

**Approved:** restrictions are never removed automatically from an `OPEN` classroom (owner's plan review). Expiry is enforced safely.

Existing: `expiresAt` defaults to `POLICY_LEASE_DURATION_MINUTES` (120). Nothing reads it after APPLY, and elapsed time never releases ownership (D11).

Proposed:

| Situation                                                    | Behaviour                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening                                                      | The gate refuses a lease with less than the minimum left (`LEASE_EXPIRING`). Proposed default: 15 minutes, set through configuration                                                                                                                                  |
| `OPEN` class, lease past `expiresAt`                         | Lease stays `VERIFIED` (or `DEGRADED`); restrictions stay; no RESTORE, RECONCILE or recovery is triggered. A derived `leaseExpired: true` appears in the scope status response (NET) and the classroom record (teacher). End restores normally. The probe still works |
| `CREATED` class whose opening failed, lease past `expiresAt` | Same flag; the restrictions stay until Cancel (item 6)                                                                                                                                                                                                                |
| Other actions while a lease is past expiry                   | Unchanged: no second APPLY (one lease per target), unrestricted start refused (item 8), manual RESTORE and recovery refused while the class is `OPEN` (section 4). Expiry never counts as abandonment                                                                 |

No new state or field: `leaseExpired` is computed as `expiresAt < now` when the response is built.

Proposed default for S2: no automatic extension of `expiresAt` while a class is open. The flag only tells people. Whether to extend, and who is alerted, are S2.

## 9. Idempotency, concurrency and retries

- **Repeated Start:** Start never calls APPLY when the class already has an active or unresolved lease. It returns `RESTRICTIONS_ALREADY_PRESENT` with `restrictionsActive` and `requiredAction`, so a timed-out request can't cause a second AdGuard write.
- **Two Starts at once:** lease acquisition is serialized under the scope lock and the target advisory lock before any write. The loser gets `SCOPE_LEASE_CONFLICT`, mapped to `RESTRICTIONS_ALREADY_PRESENT`. Exactly one APPLY reaches AdGuard.
- **Operation ID:** generated by the server per Start (`class-start-<uuid>`). The gate requires it.
- **No blind retry** (Approved requirement): the orchestration never re-sends APPLY or RESTORE. An `UNRESOLVED` result keeps the target owner and goes to operator recovery (D11 option A, Existing).
- **Retry after a refused opening:** Proposed default for S1: not allowed. Cancel is the only way out.

## 10. API summary

| Endpoint                                      | Change                                                                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sessions/:id/start`                | Restricted path (sections 2, 5–7, 9). Unrestricted path unchanged, including `NETWORK_RESTRICTIONS_NOT_RESTORED` (item 8, Existing) |
| `GET /api/sessions/:id`, teacher class list   | Add derived `restrictionsActive`, `requiredAction`, `leaseExpired`                                                                  |
| `POST /api/scopes/:scopeId/restore`           | `409 CLASSROOM_OPEN` for an open class's lease                                                                                      |
| `POST /api/scopes/:scopeId/reconcile`         | `409 CLASSROOM_OPEN` for a restoring reconcile on an open class                                                                     |
| Recovery endpoints (`/recovery-attempts/...`) | `409 RECOVERY_CLASSROOM_OPEN` at initiation and every later step                                                                    |
| `GET /api/scopes/:scopeId/status`             | Add derived `leaseExpired`                                                                                                          |

Start refusal codes:

| HTTP | Code                                                           | When                                                | State left                                        |
| ---- | -------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------- |
| 409  | `CLASSROOM_NOT_STARTABLE`                                      | Class not `CREATED`, or already opened              | Unchanged                                         |
| 409  | `JOIN_CODE_EXPIRED`                                            | Join code expired                                   | Unchanged, no write                               |
| 403  | `SCOPE_ACCESS_DENIED` (Existing)                               | No active grant on the class's scope                | Unchanged, no write                               |
| 400  | `INVALID_POLICY_PROFILE` (Existing)                            | Profile inactive or not approved for the scope      | Unchanged, no write                               |
| 409  | `POLICY_NOT_VERIFIABLE`                                        | No usable verification domain (section 6)           | Unchanged, no write                               |
| 409  | `OTHER_CLASSROOM_OPEN` (Existing)                              | Another class `OPEN` or `ENDING`                    | Unchanged, no write                               |
| 409  | `ADGUARD_TARGET_BUSY` / `ADGUARD_TARGET_UNRESOLVED` (Existing) | Target owned by an operation or recovery            | Unchanged, no write                               |
| 409  | `RESTRICTIONS_ALREADY_PRESENT`                                 | Class already has an active or unresolved lease     | Unchanged                                         |
| 409  | `RESTRICTION_VERIFICATION_FAILED`                              | Rules written, check failed (`DEGRADED`)            | `CREATED`, restrictions active; Cancel restores   |
| 409  | `RESTRICTION_OUTCOME_UNCERTAIN`                                | Write failed, timed out or uncertain (`UNRESOLVED`) | `CREATED`, target `UNRESOLVED`; operator recovery |
| 409  | `CLASSROOM_OPEN_REFUSED` + `reason`                            | Verified, an opening condition failed               | `CREATED`, restrictions active; Cancel restores   |

All new codes are API error codes, not database values. Responses never include client addresses, raw query-log entries or AdGuard configuration.

### 10.1 As implemented (29 December 2026)

Differences from the tables above, made during implementation:

- **`outcome` field.** Every Start refusal carries `outcome`, which says what happened on the network: `NOT_ATTEMPTED` (refused by a check, nothing written), `NO_CHANGE` (APPLY began but stopped before writing), `OUTCOME_UNCERTAIN`, `NOT_VERIFIED`, `APPLIED_NOT_OPENED`, or `RESTORED` (cancelled while starting; the restrictions were removed). `reason` gives the gate reason or the underlying policy code. The outcome is worked out from the operation and lease recorded for this Start, not from the error alone.
- **`restrictionsActive` is true only for a `VERIFIED` lease.** A `DEGRADED` lease (rules written, check failed) reports `restrictionsActive: false` with `requiredAction: CANCEL_TO_RESTORE`. This replaces section 7.1's "`VERIFIED` or `DEGRADED`", so the teacher is never told restrictions are active unless verified.
- **`requiredAction: NETWORK_ADMIN_REQUIRED`** for a class that hasn't started and whose lease is `UNRESOLVED` (uncertain outcome).
- **`OTHER_CLASSROOM_OPEN`** is checked in the pre-check too, before AdGuard is contacted. Lease acquisition and the gate still re-check it under the target lock.
- **`RESTRICTION_APPLY_FAILED`** (new) covers APPLY stopping before any write: AdGuard unavailable (503), filtering off, a lease conflict, or the network changing while it was read.
- **`CLASSROOM_NOT_FOUND`** (404) when the teacher doesn't own the class, as for other classroom endpoints.
- **`restrictionStatus` and `restorationRequired`** (derived) on the classroom record and both refusal bodies: `NONE`, `APPLYING`, `VERIFIED`, `NOT_VERIFIED`, `OUTCOME_UNCERTAIN`, `RESTORING`, `RESTORED`, kept apart from the SKILL §4 `networkState` label. A `DEGRADED` lease is now shown as `CHECK_FAILED` (it was sent as `DEGRADED`, which the shared type and the web did not accept).
- **Cancel during Start.** A Cancel that finds the target owned by the Start's APPLY leaves the class `ENDING` with the cancellation `PENDING` (`409 NETWORK_RESTORE_PENDING`, `completesAfterStart: true`). When the Start doesn't open, it finishes that cancellation through Cancel's own owner-checked restore, so the class becomes `ENDED` only after a verified restore. An unresolved restore is not re-sent; the class stays `ENDING` for recovery.

## 11. Implementation steps

1. **OPEN-class guards** (section 4): manual RESTORE, restoring RECONCILE, recovery at every step. Tests first. These land before any restricted class can open. **Done** (29 December 2026); the supersede and write-fence guards are not reached by a test.
2. **Derived fields** `restrictionsActive`, `requiredAction`, `leaseExpired` on the classroom record and scope status. **Done.**
3. **Verifiability check** (section 6) as a shared helper. **Done** as `behaviouralVerificationDomain`; the teacher APPLY (step 4) refuses a profile without one (`POLICY_NOT_VERIFIABLE`).
4. **Teacher APPLY entry point** `applyForClassroomStart` (sections 3.2 and 3.4). **Done.** Only step 6 calls it, so it is reached only when restricted Start is enabled, which waits on supervisor and NET confirmation of S0 and S6.
5. **Opening gate** in `classroom-management.service.ts`, replacing the `TODO(D04, T16.96)` refusal (section 5). **Done** as `openRestrictedClassroom`; reached only through step 6.
6. **Start orchestration** with the error mapping and response bodies (sections 7, 9, 10). **Done** as `ClassroomManagementService.startRestricted`, with the controller refreshing the teacher's realtime rooms after Start. `start()` hands a restricted class to it only when `RESTRICTED_START_APPROVED` is true (`restricted-start-approval.ts`); that is a code constant set to `false` (`TODO(D04 S0, S6)`), so restricted Start stays refused until a reviewed change enables it after the approvals are recorded.
7. **Shared contracts** in `packages/shared`. **Done** (`ClassroomOpenRefusal`, `ClassroomStartRefusal`, `ClassroomStartOutcome`, the derived fields).
8. **Tests** (section 12), then `pnpm lint`, `pnpm typecheck`, the API unit and e2e suites. **Done** (29 December 2026): API unit 589 passed, API e2e 661 passed, lint and typecheck clean.
9. **Documentation:** the API design rows, the testing guide, the [operator recovery procedure](adguard-operator-recovery.md) (refusal for open classes, End first), a decision-log implementation note; remove `TODO(D04, T16.96)`. **Done.**
10. **Live acceptance** on the test LAN with the real AdGuard, including the T16.82 device probe. The UI05 screen follows as its own task after S5. Procedure: [D04 LAN acceptance procedure](../testing/d04-teacher-start-lan-test.md) (prepared, not run). Two informal success-path runs passed on 29 December 2026 with a local, uncommitted approval override ([live lifecycle test](../sprints/sprint-02-evidence/classroom-live-lifecycle-2026-12-29/README.md), [live connectivity test](../sprints/sprint-02-evidence/classroom-connectivity-2026-12-29/README.md)); they do not replace this procedure.

## 12. Acceptance tests

API e2e against the real PostgreSQL schema and the fake AdGuard server, which counts the writes it receives. "No write" means the fake server's write count is unchanged.

**Start and opening**

| #   | Test                                                                                                                                         | Covers        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Restricted Start applies the pinned profile, verifies, opens; one APPLY, one `START_CLASSROOM`, `networkState` VERIFIED                      | items 1–4     |
| 2   | Start ignores any body; the request can't choose the profile, scope, domains, expiry or operation ID                                         | §3            |
| 3   | Not the owner, no grant on the class's scope, a grant on a different scope only, a revoked `TCH` role, a disabled account: refused, no write | §3            |
| 4   | The SYS/NET policy endpoints still refuse a `TCH` user; a teacher can't reach `applyForClassroomStart` through them                          | §3            |
| 5   | Version not approved for the scope by NET: refused, no write                                                                                 | §3            |
| 6   | Each gate condition in section 5 refused with its `reason`; class `CREATED`                                                                  | §5            |
| 7   | Profile edited or approval withdrawn during APPLY: `POLICY_PROFILE_CHANGED` or `PROFILE_CHANGED`; class not opened                           | item 1        |
| 8   | Another class `OPEN` or `ENDING`: refused, no write                                                                                          | shared target |
| 9   | Unrestricted Start while a lease or ownership row exists: refused                                                                            | item 8        |

**Failures and the teacher contract**

| #   | Test                                                                                                                                                                                                          | Covers     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 10  | Verified, then the join code expires or the grant is revoked before opening: `409 CLASSROOM_OPEN_REFUSED`, `restrictionsActive: true`, `requiredAction: CANCEL_TO_RESTORE`; class `CREATED`, lease `VERIFIED` | item 6, §7 |
| 11  | After test 10, `GET /api/sessions/:id` and the class list show the same two fields; Start again returns `RESTRICTIONS_ALREADY_PRESENT` with no write                                                          | §7, S1     |
| 12  | After test 10, Cancel restores and verifies; `ENDED`; `restrictionsActive` false                                                                                                                              | item 6     |
| 13  | Verification fails: `RESTRICTION_VERIFICATION_FAILED`, `restrictionsActive: true`; Cancel restores, then `ENDED`                                                                                              | items 3, 5 |
| 14  | AdGuard write times out: `RESTRICTION_OUTCOME_UNCERTAIN`; lease and target `UNRESOLVED`; no second write; class not opened                                                                                    | item 5     |
| 15  | Cancel's restore fails: class `ENDING`, cancellation `PENDING`, target `UNRESOLVED`; never `ENDED`                                                                                                            | item 7     |
| 16  | Repeated Start after success, failure and timeout, and two Starts in parallel: exactly one APPLY in total                                                                                                     | §9         |
| 17  | Cancel during APPLY: `ENDING`; after APPLY, restore and verify, then `ENDED`                                                                                                                                  | items 6–7  |
| 18  | API restart with an `APPLYING` lease: `UNRESOLVED`, Start refused. With a `VERIFIED` lease on a `CREATED` class: unchanged, `restrictionsActive: true`, Cancel restores                                       | crash      |

**Verifiability**

| #   | Test                                                                                                                       | Covers |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| 19  | `ALLOW_ALL` profile with a blocked domain: accepted, and that domain is the DNS check domain                               | §6     |
| 20  | `BLOCK_ALL` profile, a services-only profile, an allowed-domains-only profile: `POLICY_NOT_VERIFIABLE`, no lease, no write | §6     |
| 21  | Manual SYS/NET APPLY of a profile with no blocked domain: behaviour unchanged (until S8)                                   | §6     |

**OPEN-class guards**

| #   | Test                                                                                                                                                                                                                                      | Covers |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 22  | Manual RESTORE of an `OPEN` class's lease, with and without `leaseId`: `CLASSROOM_OPEN`, no write, target released                                                                                                                        | item 9 |
| 23  | Manual RESTORE of a `CREATED` or `ENDING` class's lease: unchanged                                                                                                                                                                        | item 9 |
| 24  | Restoring RECONCILE on an `OPEN` class: `CLASSROOM_OPEN`, no write. `RECONCILE_APPLY` on an `OPEN` class's `DEGRADED` lease: still allowed                                                                                                | §4     |
| 25  | Recovery initiation for an `OPEN` class's `UNRESOLVED` lease: `RECOVERY_CLASSROOM_OPEN`, no attempt row, no ownership change, rejection audited                                                                                           | §4     |
| 26  | Recovery preflight, execution, verification and finalization each refuse if the class is `OPEN`, with no AdGuard call (class forced to `OPEN` in the fixture only to prove the check)                                                     | §4     |
| 27  | `OPEN` class with an `UNRESOLVED` lease: End leaves the class `ENDING`; recovery then proceeds and finalizes; `ENDED` only after finalization                                                                                             | §4.3   |
| 28  | Race: the opening gate and manual RESTORE / recovery initiation run concurrently on the same lease. Either the class opens and the restore is refused, or the restore runs and the gate refuses (`TARGET_OWNED`); never both. No deadlock | §4.2   |

**Expiry**

| #   | Test                                                                                                                                                                                      | Covers |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 29  | Lease with less than the minimum left at opening: `LEASE_EXPIRING`, class `CREATED`                                                                                                       | §8     |
| 30  | `OPEN` class past `expiresAt`: lease still `VERIFIED`, AdGuard unchanged (no write), `leaseExpired: true` in scope status and classroom record; manual RESTORE and recovery still refused | §8     |
| 31  | `OPEN` class past `expiresAt`, then End: restore and verify, then `ENDED`                                                                                                                 | §8     |
| 32  | API restart with an `OPEN` class past `expiresAt`: lease not marked `UNRESOLVED`, ownership not taken                                                                                     | §8     |

**Probe and end**

| #   | Test                                                                                                              | Covers  |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------- |
| 33  | A class opened through Start can run a probe round; the round changes no lease, operation, ownership or audit row | item 10 |
| 34  | End of a class opened through Start: `ENDED` only after a verified restore; a failed restore keeps it `ENDING`    | item 7  |

Live acceptance (manual, real AdGuard, real student device): Start opens a restricted class; the T16.82 probe reports `CONFIRMED_BLOCKED`; End restores to the recorded baseline. Evidence goes under `docs/sprints/` with credentials, cookies and client addresses removed.

## 13. Decisions still open

Recorded in [open questions](../project-management/open-questions.md).

| ID  | Question                                                                                                          | Who             | Status in this plan                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| S0  | Supervisor and NET confirmation of D04 (the register's approvers); NET acknowledges the global AdGuard limitation | Supervisor, NET | Product owner approved B2 (29 December 2026); **blocks step 4 and step 6's restricted path**        |
| S1  | May Start be retried on a still-current verified lease after opening failed?                                      | Supervisor      | Proposed default: no; Cancel only                                                                   |
| S2  | Minimum lease time left at opening; extend `expiresAt` while open?; who is alerted                                | Supervisor, NET | Proposed default: 15 minutes; no extension; flag only. No automatic removal is Approved             |
| S4  | Verification strategy for `BLOCK_ALL` and other profiles without a blocked domain                                 | Supervisor, NET | Unsupported for restricted Start until decided (Approved)                                           |
| S5  | UX: "Restrictions verified" label at opening; copy in section 7; `UNRESOLVED` label for an open class             | Supervisor, UX  | Proposed copy; no UI work until approved                                                            |
| S6  | Teacher authorization contract (section 3)                                                                        | Supervisor, NET | Product owner selected option A (29 December 2026); **blocks step 4**                               |
| S7  | An `OPEN` class with an `UNRESOLVED` lease: keep running until the teacher ends it, or require ending?            | Supervisor, NET | Proposed default: the class keeps running, NET is alerted, and the teacher must End before recovery |
| S8  | Should the manual SYS/NET APPLY also refuse profiles without a usable verification domain?                        | NET             | Proposed default: unchanged                                                                         |

Answered by the project owner in plan review (29 December 2026): S3, recovery and restoring RECONCILE must not remove an `OPEN` classroom's restrictions (section 4).

Unchanged and still pending: D05 (including "Start without restrictions"), D06/D07, the rest of D11, D13, D27.
