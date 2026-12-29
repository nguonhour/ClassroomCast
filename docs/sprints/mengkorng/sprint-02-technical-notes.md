# Sprint 02 technical notes — Mengkong

**29 December 2026 · branch `feat/adguard-classroom-integration`**

Design decisions, safety mechanisms and limits behind the [implementation record](sprint-02-implementation.md). Decisions are recorded in the [decision log](../../project-management/decision-log.md); open items are in [open questions](../../project-management/open-questions.md).

## Component responsibilities

| Component                                                                                                                      | Responsibility                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `ClassroomManagementService` ([source](../../../apps/api/src/modules/classroom/classroom-management.service.ts))               | Class lifecycle: create, Start (restricted and unrestricted), opening gate, End, Cancel, restriction status |
| `PolicyOperationService` ([source](../../../apps/api/src/modules/policy-enforcement/policy-operation.service.ts))              | APPLY, teacher APPLY, RESTORE, RECONCILE, closing-class restore, scope status                               |
| `PolicyLeaseService` ([source](../../../apps/api/src/modules/policy-enforcement/policy-lease.service.ts))                      | Scope locking, role and grant checks, one active lease per scope, baseline and owned changes                |
| `PolicyTargetOwnershipService` ([source](../../../apps/api/src/modules/policy-enforcement/policy-target-ownership.service.ts)) | Durable ownership of the single AdGuard target; `UNRESOLVED` quarantine                                     |
| `AdGuardPolicyAdapter` ([source](../../../apps/api/src/adapters/adguard/adguard-policy.adapter.ts))                            | Baseline read, owned-change planning, write, read-back, restore                                             |
| `DnsVerificationService` ([source](../../../apps/api/src/adapters/adguard/dns-verification.service.ts))                        | Blocked and allowed DNS checks from the API host, with query-log rule correlation (D27)                     |
| `AffectedClientProbeService` ([source](../../../apps/api/src/modules/policy-enforcement/affected-client-probe.service.ts))     | Device probe rounds, challenges and classification (T16.82)                                                 |
| Policy recovery services (`policy-recovery*.service.ts`)                                                                       | Operator-assisted recovery of an `UNRESOLVED` target                                                        |
| `RealtimeServer` ([source](../../../apps/api/src/modules/realtime/realtime.server.ts))                                         | Targeted probe requests; teacher room refresh after Start                                                   |
| Student browser ([`policy-probe.ts`](../../../apps/web/src/features/guest/policy-probe.ts))                                    | Fetches the one-time probe hostname and reports what happened                                               |

## Safety mechanisms

### Authorization

- **Operator APPLY, RESTORE, RECONCILE:** SYS or NET with an unrevoked grant for the target scope.
- **Teacher APPLY (D04 S6 option A):** active TCH role and an active grant for the class's scope; only the class's pinned profile approved for that scope. Checked in the pre-check and again under lock before any AdGuard write.
- **Recovery:** NET with a grant for the scope.
- **Probe:** only the owning teacher starts a round; only selected, admitted participants can get a challenge, once each.

### Locks and ownership

- Lock order everywhere: scope → classroom → target advisory lock (`pg_advisory_xact_lock`).
- One durable ownership row for the AdGuard target. An operation that fails after it began writing leaves the target `UNRESOLVED`; nothing else may write until a NET operator recovers it. No blind retry.
- No database lock is held while AdGuard is called; each step re-checks state in its own short transaction.

### Leases and verification

- A lease records the baseline and every change the operation owns. Restore removes only owned changes and verifies that the baseline is back.
- A blocked-domain check passes only with query-log evidence that one rule owned by this lease filtered the exact domain (D27). A blocking answer alone does not pass.
- The probe's pass (`CONFIRMED_BLOCKED`) needs the same kind of evidence for the device's unique hostname. The device's own report can only make a result worse, never a pass.

### Opening gate and OPEN classes (D04)

- A restricted class opens only on the lease its own APPLY verified, under lock, with enough lease time left (proposed 15 minutes, `TODO(D04 S2)`).
- While a class is `OPEN`, manual restore, a restoring reconcile and every recovery step refuse to remove its restrictions. The teacher ends the class first.
- Restrictions are never removed automatically from an `OPEN` class whose lease passes `expiresAt`; the status shows `leaseExpired`.

### Failure handling

| Situation                             | Result                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| APPLY refused before any write        | Class stays `CREATED`; nothing on the network (`NOT_ATTEMPTED` / `NO_CHANGE`)                   |
| APPLY outcome unknown                 | Target `UNRESOLVED`; `OUTCOME_UNCERTAIN`; NET recovery required; not retried                    |
| Rules written, verification failed    | Class stays `CREATED`; `NOT_VERIFIED`; teacher cancels to restore                               |
| Verified but the gate refused to open | Class stays `CREATED`; `APPLIED_NOT_OPENED`; teacher cancels to restore                         |
| Cancel while Start is applying        | `409 NETWORK_RESTORE_PENDING`, `completesAfterStart: true`; the Start finishes the cancellation |
| Restore at End fails or is uncertain  | Class stays `ENDING`; lease `UNRESOLVED`; NET recovery, then ending again completes the class   |

## Shared AdGuard target limitation

All classes use one AdGuard Home instance. Its rules apply to every device that uses it for DNS, not only the class's students; `networkSelector` isolates nothing. The interim rule allows one `OPEN` or `ENDING` class at a time while restrictions may be present. This limits the effect but does not remove it. NET must acknowledge this explicitly before teacher-triggered APPLY is enabled. D06/D07 (concurrent scopes) remain pending.

## Implemented, pending and proposed

| Item                                                                                                            | State                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| D27 query-log evidence for blocked checks                                                                       | Implemented; approved by the project owner                                                                                  |
| Affected-client probe (T16.82)                                                                                  | Implemented; scope approved by the project owner; not reviewed                                                              |
| Teacher-triggered restricted Start (D04 B2)                                                                     | Implemented behind `RESTRICTED_START_APPROVED = false`; S0/S6 approved by the product owner, supervisor and NET **Pending** |
| NET acknowledgement of the shared target                                                                        | **Pending**                                                                                                                 |
| Minimum lease time before opening (S2)                                                                          | Implemented with a proposed default of 15 minutes; not approved                                                             |
| Verification strategy for BLOCK_ALL and services-only profiles (S4)                                             | Not designed; such profiles are refused for restricted Start                                                                |
| UI labels for restriction status (S5)                                                                           | Not built; the API returns `restrictionStatus`, the teacher screen does not show it yet                                     |
| Retry after a refused opening (S1), OPEN class with an `UNRESOLVED` lease (S7), manual APPLY verifiability (S8) | Open questions                                                                                                              |

## Known gaps

- Recovery refuses a lease whose history contains a `RECONCILE_APPLY` or `RECONCILE_RESTORE` operation (`RECOVERY_OPERATION_EVIDENCE_CONFLICT`).
- The write-fence and supersession guards for `OPEN` classes are not reached by a test.
- If the API process stops during a Start, a pending cancellation is finished by the teacher's next Cancel or by recovery, not automatically.
- Detection of a running Start in Cancel relies on the `class-start-` operation ID prefix.
- Migration order: this branch's migrations `20261227000000`–`020000` sort before `develop`'s `060000`–`140000`. They touch separate objects, so `prisma migrate deploy` gives the same schema in either order; databases that applied `develop`'s first will apply these afterwards.
