# AdGuard operator recovery design

Status: **recovery initiation, inspection, decision recording, read-only preflight, plan execution, read-only final verification and owner-checked finalization with ownership release, the write fence after an uncertain write, supervised supersession of an interrupted execution, and supervised takeover of an orphaned `ACTIVE` target implemented**. None of it has been exercised against the live AdGuard test instance. This procedure is
approved only for the dedicated MVP test instance, not shared or production
AdGuard infrastructure.

The approved operator is a staff user with the `NET` role and an active grant
for the affected enforcement scope. The operator must attest that all previous
ClassroomCast API workers able to send AdGuard writes have stopped, that the old
AdGuard process has terminated, and that AdGuard was restarted. This is an
operator attestation, not independent process verification. Stopping the old
API workers is essential: an API worker can issue another AdGuard request after
an earlier request completes, even if AdGuard was restarted in between.

After those steps, a recovery attempt must authenticate to the AdGuard control
API, check health, inspect the actual configuration, restore the saved baseline
by removing only ClassroomCast-owned changes, and verify the result. It must
keep the target quarantined until the verified result and owner-checked release
are durably recorded. Every unsuccessful or interrupted attempt remains
quarantined. Ordinary policy mutations and automatic reconciliation must remain
blocked. The backend must record the operator, target, attempt identity, time,
attestations and outcome without credentials. It must not treat elapsed time as
evidence that an old request cannot finish.

## Implementation work still required

- Supervised supersession and takeover are implemented (see
  [Write fence, supersession and takeover](#write-fence-supersession-and-takeover)).
  They rest on operator attestations, which are not independent evidence.
- Bind recovery to an unambiguous saved lease and baseline. Missing or
  conflicting legacy snapshots must fail closed.
- Adapt restore reconciliation for ambiguous writes. In particular,
  `readBackRestore` currently skips entries recorded as `applied: false`; that
  is insufficient evidence for an ambiguous write that may have completed
  after that state was recorded. Do not delete unrelated external entries or
  report success if ownership cannot be established safely.
- Restoration, verification and finalization under the current recovery
  owner are implemented and tested with fakes and PostgreSQL (Phases 4B–6).
  They have not been exercised against the live AdGuard test instance.

`AdGuardClient.verifyManagementAuthentication()` supplies one prerequisite: it
requires credentials, rejection of an anonymous control request, and a
successful authenticated request. Inspection, preflight, execution and
verification call it before reading AdGuard. It does not itself verify the
restart or release quarantine.

## Persistence foundation

`PolicyRecoveryAttempt` stores the effective target, scope, operator, optional
lease, attestation timestamps and recovery status. `PolicyRecoveryFinding`
stores per-inspection evidence and preserves the nullable snapshot-applied
value. Neither is proof of historical ownership. A target can have at most one
nonterminal attempt; a recovery association on target ownership requires that
the target remain `UNRESOLVED` and match the attempt's target identity.
Recovery decisions are immutable `AuditEvent` records with versioned details
and the approved KEEP, REMOVE or UNABLE_TO_DETERMINE decision.

The database constraints do not provide the complete recovery procedure.
The `POST /scopes/:scopeId/recovery-attempts` entry point requires NET and an
active scope grant, plus both explicit restart attestations. It requires exactly
one active lease on the same scope, locks the target row, and records attempt,
attestations, recovery ownership and audit together. It does not contact
AdGuard or release the target. Missing or ambiguous leases require review.
Rejected acquisition attempts are audited after authorization. No recovery
owner token is returned to the caller.

`POST /scopes/:scopeId/recovery-attempts/:attemptId/inspect` requires NET and
the active scope grant. It holds no database transaction during AdGuard
requests. A short transaction locks the target ownership row, checks the
recovery owner, grant, attempt, lease and inspection history, and records
`RECOVERY_INSPECTION_STARTED`. Management authentication, health and
configuration reads follow outside any transaction. A second short
transaction re-locks the row and requires the same owner token, attempt state,
lease evidence and latest revision before saving the result. If another
inspection committed first, this one fails with `RECOVERY_INSPECTION_CONCURRENT`;
changed lease evidence gives `RECOVERY_INSPECTION_STALE`. Decisions and
preflight can commit while an inspection reads AdGuard; a later inspection
revision makes them stale. The saved baseline,
planned changes and policy version must agree. Each completed inspection has a
revision and configuration digest in its audit event; ambiguous findings are
appended for that revision. A matching value or `applied: true` does not prove
provenance, so present planned entries are ambiguous. The current snapshot
contains no evidence sufficient to classify an entry as known owned.

Inspection does not write to AdGuard, release ownership or make a decision.
Decision recording checks the latest committed revision but does not re-read
AdGuard. Before any future decision execution or restore, the service must
re-read the live configuration and reject stale evidence. The digest is a change indicator, not proof that
external configuration stayed unchanged between reads. Operators must pause
external changes during recovery. Failed or interrupted inspection leaves the
target unresolved; transaction timeout aborts persistence.

`POST /scopes/:scopeId/recovery-attempts/:attemptId/findings/:findingId/decisions`
requires NET and an active scope grant. It records `KEEP`, `REMOVE` or
`UNABLE_TO_DETERMINE` with a reason as an immutable audit event under the target
ownership lock. Only pending, ambiguous findings from the latest completed
inspection can receive a decision. A second submission for the same finding,
including an identical retry, returns `RECOVERY_DECISION_ALREADY_RECORDED`;
reviewing again requires a new inspection and a new finding. Findings stay
pending because recording a decision does not execute it. In particular,
`UNABLE_TO_DETERMINE` is not permission to proceed with future automatic
recovery. Future execution must enforce this and revalidate all decisions and
the live configuration before any change. Decisions do not prove provenance.

## Read-only preflight

Each new inspection saves its complete adapter-visible configuration in an
immutable revision-bound snapshot. Existing digest-only inspections must be
repeated. `POST /scopes/:scopeId/recovery-attempts/:attemptId/preflight` requires
NET, the scope grant and the latest inspection revision. It checks the snapshot,
baseline, planned policy entries and one KEEP or REMOVE audit decision for each
finding; UNABLE_TO_DETERMINE blocks planning. It reads AdGuard twice without a
database transaction and compares both reads directly to the saved snapshot.
It then re-locks the ownership row and rechecks the evidence before storing an
immutable, versioned plan and audit event. Missing baseline entries and
ambiguous duplicate removals require manual review. The plan preserves the
baseline, approved KEEP entries, and unrelated entries; it does not execute.

The lease's operation records must be consistent: exactly one `APPLY`, only
`APPLY` or `RESTORE` actions, and no `RESTORE` already marked `COMPLETED`.
Otherwise preflight returns `RECOVERY_OPERATION_EVIDENCE_CONFLICT`. A plan
persisted by another preflight while this one was reading AdGuard makes this
one stale (`RECOVERY_PREFLIGHT_STALE`), so concurrent preflights store at most
one plan. Conflict and availability rejections are audited as
`RECOVERY_PREFLIGHT_REJECTED` with the revision and error code only.
Preflight does not change the attempt status or the ownership row.

Each plan stores a SHA-256 digest of the recovery owner token
(`ownerTokenDigest`), never the token. `assertPlanCurrent` is a read-only check
for future execution: inside the ownership-locked transaction it requires the
same recovery owner, an attempt still awaiting decisions, the newest plan of
the latest inspection revision and snapshot, a matching owner digest, and
exactly the decisions the plan references. Otherwise it returns
`RECOVERY_PLAN_NOT_CURRENT`. Execution (below) calls it before any write.

Rejected inspection, decision and preflight requests, including missing roles
or grants, are audited as `RECOVERY_INSPECTION_REJECTED`,
`RECOVERY_DECISION_REJECTED` or `RECOVERY_PREFLIGHT_REJECTED` with the error
code, HTTP status and, where given, revision and finding ID. Operator reasons,
messages and AdGuard errors are never recorded. A request for an attempt that
does not exist in the given scope is not audited: the audit schema requires an
existing attempt for recovery details.

The plan (`schemaVersion: 1`) records the attempt, target, scope, lease,
inspection revision and snapshot, decision references (finding, audit event,
decision), the passed validation checks, `retained` (KEEP) and `removals`
(REMOVE) entries, `untouched` baseline and unrelated administrator entries
with counts, the expected final configuration, and SHA-256 digests of the
baseline, current and expected configurations. The plan row may contain rule
values; its audit event holds only digests and counts.

## Plan execution (Phase 4B)

`POST /scopes/:scopeId/recovery-attempts/:attemptId/execute` with `{ planId }`
requires NET and the active scope grant. It follows the approved D11 option A
failure policy and the D27 option A recovery vocabulary (see the decision log).

1. **Start.** A short transaction locks the ownership row, checks the recovery
   owner, grant and attempt (`AWAITING_OPERATOR_DECISIONS`), requires
   `assertPlanCurrent` and that the plan never started before, then moves the
   attempt to `VERIFYING` and records `RECOVERY_EXECUTION_STARTED` with a new
   execution ID. `VERIFYING` durably blocks inspection, decisions, preflight
   and a second execution (`RECOVERY_EXECUTION_IN_PROGRESS_OR_DONE`).
2. **Revalidate.** Outside any transaction: management authentication, health
   and a live read. The live configuration must equal the plan's starting
   state (digest of every field except the observation time). A short
   transaction then rechecks the grant, recovery owner, plan currency and
   that this execution is still the attempt's latest.
3. **Write.** AdGuard replaces each list as a whole, so execution sends at most
   one user-rule list and one blocked-service list (with the live schedule):
   the live lists with exactly one copy of each approved REMOVE taken out. An
   entry present more than once, retained (KEEP), in the baseline or not in
   the plan is never removed; the result must equal the plan's expected
   configuration digest. The DNS cache is not cleared.
4. **Completed.** `RECOVERY_EXECUTION_COMPLETED` with counts only. The attempt
   stays `VERIFYING`, the lease stays `UNRESOLVED`, the target stays
   quarantined. Final verification (Phase 5) and owner-checked finalization
   and release (Phase 6) are separate steps, described below.
5. **Failed.** No retries. Any failure records `RECOVERY_EXECUTION_FAILED` with
   a fixed code, the stage (`REVALIDATION`, `RULE_WRITE`, `SERVICE_WRITE`,
   `FINALIZE`), whether AdGuard may have changed and whether the rule write
   completed. Any error after a write was sent is `RECOVERY_EXECUTION_WRITE_UNCERTAIN`:
   a timeout does not prove the write failed. If the same recovery owner still
   holds the target, the attempt returns to `INSPECTING`, so a fresh
   inspection, new decisions and a new preflight are required. Otherwise the
   failure is recorded and nothing changes. When AdGuard may have changed,
   the attempt is blocked until an operator records a write fence for that
   execution (see below).
6. **Interrupted.** If the process stops, no worker records a result: the
   attempt stays `VERIFYING` with only a start event and remains blocked.
   Nothing resumes it. Clearing it requires supervised supersession (see
   below).

Requests refused before execution starts are audited as
`RECOVERY_EXECUTION_REJECTED`. No `PolicyOperation` row is created. Audit
details hold IDs, counts, codes and stages only, never rule values, owner
tokens, credentials or error text. Lease `expiresAt` is not consulted.

## Final verification (Phase 5)

`POST /scopes/:scopeId/recovery-attempts/:attemptId/verify` with `{ planId }`
requires NET and the active scope grant. It never writes to AdGuard, never
changes the ownership row and never marks the lease `RESTORED` or the attempt
`COMPLETED`.

1. **Start.** A short transaction locks the ownership row and checks the
   recovery owner, grant and that the attempt is `VERIFYING`. `VERIFYING`
   alone is not trusted, because an interrupted execution is also
   `VERIFYING`: the attempt's latest execution event must be
   `RECOVERY_EXECUTION_COMPLETED`, and that execution's start and completion
   must both name the requested plan (otherwise
   `RECOVERY_EXECUTION_NOT_COMPLETED` or `RECOVERY_PLAN_NOT_CURRENT`). The
   plan must pass `assertPlanCurrent` for `VERIFYING` and name the same
   target, attempt, scope and lease. Its stored expected configuration must
   still be a valid configuration whose digest is the plan's expected digest,
   with every approved removal absent. The transaction records
   `RECOVERY_VERIFICATION_STARTED` with a sequence number taken under the
   lock.
2. **Read.** Outside any transaction: management authentication, health and
   the configuration (status, user rules, blocked services and schedule).
3. **Compare.** The live configuration is compared with the plan's complete
   expected configuration exactly as AdGuard returned it: no trimming, case
   folding, deduplication or reordering; only the observation time is
   ignored. Categories are reported separately: protection, adapter, baseline
   entries, kept entries, removed entries, unrelated entries, no unexpected
   entries, user-rule list, blocked-service list, schedule and the digest of
   the whole configuration. Entry categories compare the number of live
   copies with the expected number, so a lost or added duplicate is a
   difference. Verification passes only if every category matches.
4. **Finish.** A short transaction rechecks the owner token, grant, attempt,
   completed execution and plan, and requires this verification to hold the
   latest sequence number (otherwise `RECOVERY_VERIFICATION_CONCURRENT`). It
   then records `RECOVERY_VERIFICATION_PASSED` (the attempt stays `VERIFYING`)
   or `RECOVERY_VERIFICATION_FAILED`. A failure returns the attempt to
   `INSPECTING` (approved D11 option A), so a fresh inspection, decisions,
   preflight and execution are required. If a recheck fails, no result is
   recorded and nothing changes.

Failure codes: `RECOVERY_VERIFICATION_MISMATCH` (HTTP 409, with the differing
category names), and `RECOVERY_VERIFICATION_AUTH_FAILED`,
`RECOVERY_VERIFICATION_UNHEALTHY` or `RECOVERY_VERIFICATION_READ_FAILED`
(HTTP 503). An unreachable, unhealthy or timed-out AdGuard is always a failed
verification, never a pass. Result events hold IDs, the plan, execution and
inspection revision, per-category results, the observed and expected digests
and entry counts; never rule values, owner tokens, credentials or error text.
Requests refused before a result is recorded are audited as
`RECOVERY_VERIFICATION_REJECTED`. Re-verifying after a pass is allowed and
records a new result. Finalization (below) requires that the verification
with the highest sequence passed for the latest completed execution of the
current plan, and checks AdGuard again before release.

## Finalization and ownership release (Phase 6)

`POST /scopes/:scopeId/recovery-attempts/:attemptId/finalize` with
`{ planId }` requires NET and the active grant for the exact scope.

1. **Check.** A short transaction locks the ownership row and requires:
   the attempt is `VERIFYING` in this scope and still owns the `UNRESOLVED`
   target with the same token; its lease is `UNRESOLVED`, in the same scope,
   and the only active lease (the invariant initiation required, since every
   scope uses the same AdGuard target); the latest execution completed the
   requested plan (start and completion name it); the plan passes
   `assertPlanCurrent` and binds this target, attempt, scope, lease and owner
   token digest; and the verification with the highest sequence number has a
   `RECOVERY_VERIFICATION_PASSED` result for the same plan, execution and
   inspection revision. An older pass, a newer failure, a newer start without
   a result (crashed or rejected verification), or a pass for another plan or
   execution is refused with `RECOVERY_VERIFICATION_REQUIRED`. Ordering uses
   the sequence number, never timestamps.
2. **Fresh AdGuard check.** Outside any transaction: management
   authentication, health and the complete configuration, compared with the
   plan exactly as in Phase 5. Nothing is written to AdGuard.
3. **Commit.** One transaction repeats every check of step 1 and requires the
   same owner token, lease, execution and verification as before the read.
   It then records `RECOVERY_FINALIZATION_STARTED`, moves the lease
   `UNRESOLVED` -> `RESTORED` after an owner check, moves the attempt
   `VERIFYING` -> `COMPLETED` with `completed_at` and a sanitized
   `verification_summary`, releases the target with
   `PolicyTargetOwnershipService.releaseRecovery` (deletes the ownership row
   only for the same token, attempt and `UNRESOLVED` state), and records
   `RECOVERY_FINALIZATION_COMPLETED`. Any error rolls back all of it, so the
   target can never become available while the lease or attempt is
   incomplete, and a crash before commit leaves the earlier state unchanged.

If the fresh check fails or differs, nothing is finalized or released:
`RECOVERY_FINALIZATION_FAILED` is recorded (`RECOVERY_FINALIZATION_MISMATCH`,
HTTP 409; or `RECOVERY_FINALIZATION_AUTH_FAILED`,
`RECOVERY_FINALIZATION_UNHEALTHY`, `RECOVERY_FINALIZATION_READ_FAILED`, HTTP 503) and, if every precondition still holds, the attempt returns to
`INSPECTING` for a fresh cycle (approved D11 option A). If a database
condition changed during the read, the request is refused, nothing changes,
and it is audited as `RECOVERY_FINALIZATION_REJECTED`. A repeated request
after success is refused with `RECOVERY_ALREADY_FINALIZED`. The DNS cache is
not cleared.

**External administrators.** The fresh check proves the configuration only at
the moment it was read. No database transaction can stop an AdGuard
administrator from changing the configuration between that read and the
commit, or afterwards. External AdGuard configuration changes must therefore
remain paused until finalization has completed.

The backend cannot lock out external AdGuard administrators. Two reads can
detect observed drift but cannot prove no change occurred between observations
or after the final read. The approved operator procedure therefore requires
external configuration changes to remain paused throughout recovery. Future
execution must re-read and revalidate the plan and all ownership and decision
evidence immediately before any mutation; a preflight plan is not a grant to
release quarantine.

External changes must stay paused throughout recovery; the backend cannot
enforce this. Execution, fencing, supersession, owner-checked finalization and
verification of the expected final configuration are implemented as described
above. That configuration is the baseline plus explicitly approved
retained entries; KEEP does not prove historical ownership. A persisted status
or operator decision cannot by itself release quarantine.

## Write fence, supersession and takeover

These operations were authorized in the project owner's Step A safety
hardening and takeover instructions (27–28 December 2026; see the decision
log). Each requires the `NET` role and an active grant for the exact scope,
rechecked inside the final transaction, and each rests on operator
attestations that the server cannot verify. None releases the target.

- **Write fence** — `POST /scopes/:scopeId/recovery-attempts/:attemptId/write-fence`
  with `{ executionId, previousWorkersStopped: true, adguardStoppedAndRestarted: true }`.
  After an execution failure where AdGuard may have changed, inspection,
  preflight and plan-currency checks are refused with
  `RECOVERY_WRITE_FENCE_REQUIRED` until a fence is recorded for exactly that
  execution (`RECOVERY_WRITE_FENCE_ATTESTED`). The fence must come from a
  different API process than the one that sent the write, and plans from
  inspections at or below the fenced revision cannot run; a fresh inspection is
  required. Rejections are audited as `RECOVERY_WRITE_FENCE_REJECTED`.
- **Supersession** — `POST /scopes/:scopeId/recovery-attempts/:attemptId/supersede`
  with `{ reason, previousWorkersStopped: true, adguardStoppedAndRestarted: true }`.
  Only for an attempt left in `VERIFYING` by an execution that started but
  never completed, started by another API process
  (`RECOVERY_EXECUTION_MAY_BE_RUNNING` otherwise). The attempt becomes
  `SUPERSEDED`; ownership stays `UNRESOLVED` with a new owner token and no
  attempt; the lease is unchanged. `RECOVERY_SUPERSEDED` records the reason,
  attestations and digests of the old and new owner tokens. A new attested
  initiation is then required.
- **Takeover of an orphaned `ACTIVE` target** — `POST /scopes/:scopeId/target-takeover`
  with `reason` and four attestations set to `true`: `previousWorkersStopped`,
  `adguardStoppedAndRestarted`, `workersStoppedBeforeAdguardRestart` and
  `classroomNoLongerRelyingOnPolicy`.
  For an `ACTIVE` ownership row left by a crashed APPLY or RESTORE. In one
  transaction it moves ownership to `UNRESOLVED` with a new token, moves the
  scope's single eligible lease and its pending operations to `UNRESOLVED`
  (setting `completed_at`, which means normal processing ended, not that
  AdGuard applied the change), and creates a recovery attempt in
  `INSPECTING`. It is refused when there is no lease or more than one, when
  this API process still holds the owner token (`TARGET_OWNER_MAY_BE_RUNNING`),
  when the confirmation is missing, and when the lease's classroom is
  `CREATED` or `OPEN` or its state cannot be established
  (`TARGET_TAKEOVER_CLASSROOM_ACTIVE`, `TARGET_TAKEOVER_CLASSROOM_UNVERIFIED`).
  A closing classroom (`ENDING` or `ENDED`) is accepted: a class stays
  `ENDING` while its lease is unrestored, so it must be recoverable before it
  can end. Takeover changes no classroom state and no class operation; after
  finalization, retrying Cancel or End finishes the class, and a pending
  `CANCEL_CLASSROOM` keeps its operation ID. Audit events:
  `POLICY_TARGET_TAKEN_OVER`, `POLICY_TARGET_TAKEOVER_REJECTED`. The target
  stays quarantined until normal Phase 6 finalization.

## Startup check and classroom closure

These came from `origin/develop` (T16.92, T16.97) and were joined to target
ownership when that branch was merged.

- **Startup check** — when the API starts, it marks leases whose work was
  interrupted, or whose class ended without restoration, as `UNRESOLVED`. It
  does so only when no ownership row exists, and claims the row for that
  transaction so no operation can start meanwhile. If any lease was marked,
  the row is kept as an `UNRESOLVED` target with a new token and no attempt,
  so operator recovery can start from it. Otherwise the row is removed. When
  a row already exists (an operation may still be running in another API
  process, or recovery owns the target), the check changes nothing and leaves
  the case to takeover or recovery. It writes no audit event.
- **Classroom closure** — ending or cancelling a class with an active lease
  restores it through the ordinary owner-checked path: the target is acquired,
  the owner is checked before every AdGuard write and at final persistence,
  and it is released only when restoration finishes cleanly. A failed or
  uncertain restoration leaves the target `UNRESOLVED` for recovery. A
  `PENDING` operation found on the lease is treated as interrupted: the lease
  and operation become `UNRESOLVED` and the target is quarantined, never
  released. If the target is owned elsewhere, nothing is sent and the class
  stays `ENDING` until ending or cancelling is retried. The class becomes
  `ENDED` only once no lease of it is active or unresolved. An APPLY or
  reconciliation that finishes after its class began closing restores the
  lease before releasing the target. Ending or cancelling a class with no
  active lease does not touch the target. A cancellation keeps a pending
  `CANCEL_CLASSROOM` class operation until restoration is verified, so
  retrying, ending the class or closing its media cannot turn it into an
  ordinary end.
- **Shared target** — because AdGuard rules are global, APPLY is refused
  (`OTHER_CLASSROOM_OPEN`) while any other classroom is `OPEN` or `ENDING`,
  and an unrestricted class cannot start while a lease is active. Both checks
  run under the target advisory lock, so they cannot both pass.

## Open classrooms (D04)

Recovery never removes the restrictions of a classroom that is `OPEN`.
Initiation, preflight, execution, verification, the write fence, supersession
and finalization each check the attempt lease's classroom after the scope
lock, before any AdGuard request or saved decision, and refuse with
`409 RECOVERY_CLASSROOM_OPEN`; the refusal is audited with that step's
existing rejection event. Takeover already refuses `CREATED` and `OPEN`
classrooms. Manual restore and a restoring reconcile refuse an `OPEN`
classroom with `409 CLASSROOM_OPEN`.

When an `OPEN` classroom's lease is `UNRESOLVED`, the teacher ends the class
first. Ending leaves it `ENDING` because the target is quarantined, and
recovery can then proceed. Ending the class again after finalization
completes it.

Known gap: preflight accepts only `APPLY` and `RESTORE` operation evidence.
A lease whose history contains a `RECONCILE_APPLY` or `RECONCILE_RESTORE`
operation is refused with `RECOVERY_OPERATION_EVIDENCE_CONFLICT`, so such a
lease cannot be recovered through this procedure yet.
