# ClassroomCast database design review

> **Historical review:** Preserved rationale and findings. The active design is defined by [04-database-design.md](../04-database-design.md) and [detailed-database-design.md](../detailed-database-design.md). This document is not a competing specification.

**Review status:** Discussion draft; no schema, migration, or application change is proposed as approved.

**Scope:** Review of the existing conceptual model against the project requirements and documented workflows.

**Technology:** No database engine or persistence technology is selected by this review.

## 1. Review basis and status labels

The current conceptual design is documented in [04-database-design.md](../04-database-design.md), with its earlier model sketch in [ARCHITECTURE-AND-FLOWS.md](../../../../../classroomcast_v1/ARCHITECTURE-AND-FLOWS.md). The workflow and requirement basis includes the [functional requirements](../../../01-requirements/04-functional-requirements.md), [business rules](../../../01-requirements/07-business-rules.md), [use cases](../../../01-requirements/08-use-cases.md), [system workflows](../../02-system-workflows.md), [API design](../../05-api-design.md), [security design](../../06-security-design.md), and original detailed flows in [REQUIREMENTS-AND-ACTIVITIES.md](../../../../../classroomcast_v1/REQUIREMENTS-AND-ACTIVITIES.md).

The repository describes planning/design materials, not a deployed or tested application. Accordingly, “workflow interaction” below means the persistence behavior implied by the documented process, not observed runtime behavior.

- **Existing design** — stated in the current conceptual model or its source sketch.
- **Confirmed requirement** — present in the project’s requirement/workflow baseline. The documentation still marks teacher acceptance as pending; this label does not claim approval or implementation.
- **Proposed improvement** — a review recommendation only, not a decision or schema change.
- **Unresolved design decision** — an issue that needs an owner’s choice before the affected design can be finalized.

## 2. Existing database model overview

The design has eight named entities and two main concerns:

1. **Classroom operation:** `User`, `ClassroomSession`, and `Participant` cover classroom ownership and class-scoped participation.
2. **Policy control and evidence:** `PolicyProfile` / `PolicyVersion`, `EnforcementScope`, `PolicyLease`, `PolicyOperation`, and `AuditEvent` cover reusable restrictions, authorized network scope, temporary application/restoration, and action records.

It is a logical sketch, not a physical schema. Fields, keys, nullability, constraints, role representation, token storage, transaction boundaries, and database-engine behavior are not fully specified. The design correctly treats live media as an SFU responsibility rather than data to store in the application database; the source architecture explicitly says the database stores application records, not the live video stream.

### Existing ERD and relationships

The following reproduces the relationships shown in the current draft. `AuditEvent` is listed as an entity in the catalogue but is not connected in the ERD.

```mermaid
erDiagram
 USER ||--o{ CLASSROOM_SESSION : owns
 CLASSROOM_SESSION ||--o{ PARTICIPANT : contains
 POLICY_PROFILE ||--|{ POLICY_VERSION : versions
 ENFORCEMENT_SCOPE ||--o{ POLICY_LEASE : scopes
 CLASSROOM_SESSION ||--o{ POLICY_LEASE : requests
 POLICY_VERSION ||--o{ POLICY_LEASE : selects
 POLICY_LEASE ||--o{ POLICY_OPERATION : records
```

**Existing design:** A user owns zero or more sessions; a session contains participants; a profile has versions; a lease associates a scope, session, and selected policy version; a lease records operations.

**Proposed improvement:** Make the omitted audit associations and the identity/authority behind each relationship explicit in the logical model. `AuditEvent.actor`, `scope`, and `session` need defined reference semantics, including how service-triggered actions are represented. Also clarify whether a lease references one immutable desired version and how the `prior version/snapshot` is represented when the previous effective network rules were not created by ClassroomCast.

**Unresolved design decision:** The sketch does not show whether profile authors/approvers, scope grants, or participant identity are foreign-key relationships, configuration references, or deliberately not retained. Do not infer a role/scope grant model from the ERD.

## 3. Requirement-to-entity mapping

| Entity | Requirements and use cases supported | Primary workflow use |
|---|---|---|
| `User` | Teacher authorization for T01–T08; administrator authorization for NAC16; actor attribution for NAC11. Account and role administration are described as supporting/proposed scope rather than a separately numbered core requirement. | Authenticate teacher or administrator; verify ownership/scope before mutations. |
| `ClassroomSession` | T01 (unique session and join code), T08 (joining information), NAC05 (class-start trigger), NAC06 (end/restore trigger), and the class-lifecycle rules. | Create class, open/close admission, hold lifecycle status, coordinate policy and media. |
| `Participant` | S01–S02 (join path and code), T05–T06 (roster and admission/removal/block), S06–S07 (reconnection/status). | Request admission, await or receive a decision, view as admitted, reconnect, or lose access. |
| `PolicyProfile` / `PolicyVersion` | NAC02–NAC04 (categories, domains, defaults), NAC07 (reusable profiles), NAC08 (exceptions); NAC14/NAC20 and related flows only if selected. | Create/edit a profile, preserve versions, select the version intended for a policy operation. |
| `EnforcementScope` | NAC01, NAC05–NAC06, NAC10, NAC12–NAC13, NAC16–NAC18; CN10/OR12 for approved integration. | Identify the authorized enforcement target and supported adapter capabilities. |
| `PolicyLease` | NAC01, NAC05–NAC06, NAC12–NAC13; business rules for prior-state preservation, exclusivity, expiry, restoration, and recovery. | Capture the policy scope/session association and owned temporary changes through apply and restore. |
| `PolicyOperation` | NAC10–NAC13 and the durable apply/verify/restore/retry flows. | Persist policy action intent and outcome so retries do not blindly repeat completed mutations. |
| `AuditEvent` | NAC11 (administrator actions and timestamps), NAC10 (truthful status), and authorization/recovery accountability. | Record a minimal actor/action/scope/time/outcome trail for privileged and lifecycle events. |

This mapping does not imply that every supporting or lower-priority feature needs a new entity. In particular, schedules/imports, material sharing, optional participation, and session-history summaries are not part of the current eight-entity core and should only be designed if their scope is approved.

## 4. Workflow-to-database interaction analysis

| Workflow | Data that must be created/read/updated | Persistence and integrity implications |
|---|---|---|
| **Teacher creates a classroom (F04 / UC01)** | Read the authenticated `User`; create a `ClassroomSession` with its owner, stable ID, protected join-code representation, and initial state; associate the prepared media-room identifier/status as available. | A join code must be unique among active classes and not usable after class closure/expiry. Class creation and uniqueness handling must be concurrency-safe. Creating a class is not the same event as starting capture or applying restrictions; D04 leaves the policy trigger to an explicit decision. |
| **Student joins and requests admission (F05 / UC02)** | Read the session by code and current lifecycle; create or update a session-scoped `Participant` with the request/decision state and minimal agreed identity; read current capacity and block eligibility. | A valid code is not admission. Pending/rejected requests have no viewer grant. The existing final check and seat allocation must be atomic, including the last-seat race; do not reserve a seat while pending unless D02 chooses that behavior. Rate limiting and code verification do not require storing raw codes or unnecessary join histories. |
| **Teacher admits or rejects (F05/F08 / UC02/UC04)** | Reauthorize the owning teacher; read the participant’s current state and class; update only a still-pending participant; on approval persist admission before issuing or refreshing a media grant. | Recheck class state, code validity, block status, and capacity at commit. A denied non-owner action must not change the request. Token material should not be stored in recoverable plaintext; retain only a safe reference or required non-secret metadata if justified. |
| **Teacher starts screen/audio broadcast (F06 / UC03)** | Read session state and publisher authority; update the current publication state/version and record the result of the SFU interaction; read admitted participants for permitted notifications/subscriptions. | Media frames remain in the SFU, not the database. Session existence and `mediaRoomId` do not express whether the current publication is starting, active, paused, or stopped. A failed authorization or SFU operation must not be recorded as a successful broadcast. |
| **Teacher pauses, resumes, or stops (F07 / UC03)** | Read class and current publication identity/state; apply an authorized transition; record a versioned result. | Pause/stop must not end the class or remove admissions. A stale response must not revive an old publication. The current schema has no explicit media publication lifecycle or durable class-control operation identity. |
| **Teacher removes or blocks a participant (F08 / UC04)** | Read class-scoped participant; update access state; revoke/expire applicable grants; record the result; refresh roster state. | Removal and blocking both revoke current access; a block additionally prevents a matching rejoin for a duration/identity scope still to be decided. A transient connection loss is not removal. A session-scoped `Participant` cannot by itself recognize an anonymous person across sessions or after identity reset. |
| **Teacher ends the classroom (F13 / UC08)** | Read/authorize owner; move `ClassroomSession` through ending to an honest terminal state; close new joins/publishing; persist media closure outcome; trigger/read the applicable `PolicyLease` and `PolicyOperation` restoration track; write audit outcomes. | Application/media closure and policy restoration are independent outcomes. Ended class access must not wait for policy service availability, but unresolved cleanup/restoration must remain visible and recoverable. `endedAt` alone cannot distinguish “class closed” from “media closure verified” or “policy restore pending.” |
| **Apply/verify/restore policy (F09/F10/F13/F14)** | Read selected immutable policy version and authorized scope; create a lease and durable operation before external mutation; persist prior state, desired state, expiry, attempts, verification evidence/time, and result. On restoration, reconcile and update lease/operation separately from class lifecycle. | Enforce one active lease per scope if that rule is retained. Prevent duplicate or conflicting concurrent operations; restore only changes owned by ClassroomCast, and do not overwrite external IT changes. “Requested/applied” is not “verified”; status should include tested scope and time. |

## 5. Existing entity analysis

### `User`

- **Existing design:** `id`, role(s), and credential hash; teacher/admin provisioning is authorized. It owns `ClassroomSession` records in the ERD.
- **Purpose and requirements:** Identifies privileged actors and supports owner checks for class creation/control, scoped administration, and attribution of audit events.
- **Workflow/lifecycle:** Provision or authenticate; authorize each action against class ownership or an assigned network scope; retain the actor identity needed for permitted audit retention.
- **Sufficiency and relationships:** A role list alone does not specify whether a person can hold multiple roles, how a role is granted/revoked, or how network-scope authorization is assigned. `AuditEvent.actor` has no defined relationship to `User` and must also accommodate backend/expiry service actions.
- **Integrity/privacy:** Define role values and uniqueness for the chosen login identifier; never persist plaintext credentials or infer rights from a client-supplied role. The exact authentication provider and credential format are not selected.

### `ClassroomSession`

- **Existing design:** `id`, `teacherId`, `joinCodeHash`, `state`, `openedAt`, `endedAt`, and `mediaRoomId`.
- **Purpose and requirements:** Represents the class lifecycle, owner, join credential and link to the SFU room; supports T01/T08, policy-start/end coordination, and class-scoped permissions.
- **Workflow/lifecycle:** Created before join; may be available while media is unavailable; opens for joining; can remain open while publication is stopped/paused; transitions through ending and ended. A class end is not equivalent to broadcast stop or policy restoration completion.
- **Sufficiency and relationships:** The lifecycle state is present but its valid transitions and meaning of `openedAt` are undefined. It has no explicit media publication status/version or verified-closure result. `PolicyLease` links policy activity, but media closure is not independently represented.
- **Integrity:** Enforce one active join code per active session and prevent code reuse after closure according to the agreed lifecycle. Define how owner deletion, retries after partial creation, and media-room setup failure affect the session record.

### `Participant`

- **Existing design:** `id`, `sessionId`, admitted identity/token reference, `admissionState`, and `lastSeenAt`.
- **Purpose and requirements:** Represents a person/device’s relationship to one class, including admission and roster/reconnection state.
- **Workflow/lifecycle:** A request may be pending, admitted, rejected, removed, or blocked; connection state may change independently. Only currently admitted participants should receive/refresh viewer grants.
- **Sufficiency and relationships:** `admissionState` is not a complete state machine and does not distinguish request status from transient connectivity. Identity, duplicate/re-entry handling, request timestamps, actor/decision, block duration, and meaning of token reference are unspecified. The existing `sessionId` relationship is appropriate for session-scoped participation.
- **Integrity/privacy:** At most one effective seat per agreed participant identity/session, with the exact identity key pending D03. Do not use display name or join code as proof of identity. Minimize retained identifiers and do not retain raw bearer tokens.

### `PolicyProfile` / `PolicyVersion`

- **Existing design:** A profile/version contains a default action, categories, domain rules, and allow exceptions. One profile has one or more versions; a lease selects a version.
- **Purpose and requirements:** Stores reusable configurations for NAC02–NAC04, NAC07–NAC08 and selected lower-priority policy tools.
- **Workflow/lifecycle:** Administrators edit and validate a profile; applying a profile selects a specific version; later edits must not silently change the meaning of an already-applied version.
- **Sufficiency and relationships:** Version ownership/history and lease selection are sketched. There is no explicit author/approver association, approval status per enforcement scope, or agreed rule precedence/subdomain semantics. These are policy/governance decisions, not assumed extra entities.
- **Integrity:** Consider unique `(profile, version)` and immutable applied versions; validate rule syntax and exceptions against protected local services. Do not place network credentials in profile data or exports.

### `EnforcementScope`

- **Existing design:** Adapter type, authorized network selector, capability flags, and a secret reference.
- **Purpose and requirements:** Identifies where policy changes may be made and the integration capabilities/limits relevant to NAC01, NAC10, NAC16–NAC18 and deployment integration.
- **Workflow/lifecycle:** A scope must be provisioned/authorized before an administrator applies a policy; status/verification must describe the actual supported client path.
- **Sufficiency and relationships:** Lease-to-scope is explicit, but the selector’s meaning, approval authority, overlapping scopes, adapter capability version, and which users may act on a scope are not. A secret reference is not itself a safe secret store.
- **Integrity/security:** Keep actual credentials outside ordinary application records in an approved protected configuration/secret mechanism; store only a non-sensitive reference if necessary. Reject unauthorized or conflicting scopes and never infer network authority from a user role alone.

### `PolicyLease`

- **Existing design:** `scopeId`, `sessionId`, prior version/snapshot, desired version, expiry, state; at most one active lease per scope.
- **Purpose and requirements:** Tracks temporary ownership of policy changes for a class/scope, restoration baseline, and expiry/recovery.
- **Workflow/lifecycle:** Created before network mutation; remains active while applying/verified/degraded; moves to restoring/restored or unresolved; release only after safe restoration or an explicitly agreed recovery condition.
- **Sufficiency and relationships:** Scope, class, and selected version are represented. “Prior version/snapshot” may not capture an external effective ruleset, ownership of individual changes, verification evidence, or conflict detection. The state transition and exact meaning of active lease need definition.
- **Integrity:** Enforce one active lease per scope transactionally if D06 confirms the policy. Do not overwrite external changes; retain enough prior/owned-change information to reconcile, with retention and protection chosen by the team.

### `PolicyOperation`

- **Existing design:** Idempotency key, `leaseId`, requested action, retry count, result, and verification timestamp.
- **Purpose and requirements:** Provides durable intent/outcome for policy apply, expiry, emergency restore, retries and verification.
- **Workflow/lifecycle:** Persist operation identity and intent before adapter mutation; resume unfinished work after restart; return the prior result for the same completed request; record unknown/failed verification honestly.
- **Sufficiency and relationships:** Its lease-specific relation is well suited to policy actions. Requester identity, action target/version, result detail, attempt timing, and verification evidence are not fully specified. It does not naturally represent media controls, participant actions, or class closure.
- **Integrity:** Scope the uniqueness of an idempotency key to the agreed requester/action/resource identity; reuse with different intent must be rejected. Do not mark an operation complete based only on an adapter acknowledgement if read-back/client-path verification is required.

### `AuditEvent`

- **Existing design:** Actor, action, scope/session, timestamp, outcome; exclude credentials and browsing history.
- **Purpose and requirements:** Supports NAC11 and supplies accountability for authorization, policy and classroom lifecycle outcomes.
- **Workflow/lifecycle:** Append a minimal event for privileged decisions/mutations and relevant outcomes; access and deletion follow an agreed retention policy.
- **Sufficiency and relationships:** The event has no ERD links or typed actor semantics. It is not a durable work queue and does not, by itself, support replay/resume of unfinished operations. The action/result vocabulary, subject reference, service actor, and correlation with an operation are unspecified.
- **Integrity/privacy:** Treat the record as an audit trail, not a student browsing history. Exclude credentials/tokens and unnecessary student identifiers; agree access, retention, and deletion before deployment.

## 6. Identified gaps and proposed improvements

### Finding 1 — Separate classroom lifecycle from media publication lifecycle

- **Existing design:** `ClassroomSession.state` and `mediaRoomId`; no explicit publication state/version is shown.
- **Confirmed requirement:** T02–T04 require starting, pausing, resuming, and stopping screen/audio publication. BR05 and F07 specify that pause/stop leave admission and the class open. BR07 requires stale publication responses not to revive an old stream.
- **Problem or limitation:** A session state cannot safely mean both “class open/ending/ended” and “broadcasting/paused/stopped.” An SFU room ID alone does not establish current publication status or distinguish a delayed response for an earlier stream.
- **Proposed improvement:** Keep `ClassroomSession` as the class lifecycle owner. Define a separate publication state/version attached to the session (or a small publication record only if concurrent/history tracking is actually required). Persist only operational state and identifiers; keep media frames in the SFU. Define which publication state is current and validate every transition against its version.
- **Reasoning:** The documented workflow has independent class, admission, and media state. A separate entity is not justified for the current single-current-broadcast scope unless concurrent publications or durable publication history becomes a requirement.
- **Requirements/workflows affected:** T02–T04, S03–S05, F06–F07, F12–F13, BR04–BR07.
- **Advantages / disadvantages:** Prevents contradictory states and stale-stream revival; makes UI/status more truthful. Adds state/transition complexity and requires the team to resolve D08/D09 pause and browser-capture semantics.

### Finding 2 — Define participant admission, connectivity, and block identity

- **Existing design:** One `Participant` per session with an `admissionState`, admitted identity/token reference, and `lastSeenAt`.
- **Confirmed requirement:** Students must enter a code (S02); the system supports teacher approval/rejection and participant removal/blocking (T06), and reconnects only while the class and admission remain valid (S06).
- **Problem or limitation:** The design does not define whether pending requests, admitted membership, and connection status are one state or separate facts. It also cannot promise cross-session block recognition when student identity may be temporary or anonymous.
- **Proposed improvement:** Preserve `Participant`; define its admission state transitions separately from connection status, record only the minimal decision/request data needed by the approved flow, and persist the block scope/duration on the participant only if it is class-scoped. Do not add a global blocklist model until D03 chooses an identity that can support it.
- **Reasoning:** The current entity already models a session-scoped member/request. The unresolved identity policy determines whether any broader block record is valid or useful.
- **Requirements/workflows affected:** S01–S02, S06–S08, T05–T06, F05/F08/F12, BR02–BR03/BR08.
- **Advantages / disadvantages:** Clarifies atomic admission, reconnection, and removal without premature identity collection. A class-scoped block cannot reliably prevent the same anonymous student joining a different class; stronger recognition requires an explicit identity and privacy decision.

### Finding 3 — Make class-control retries and closure outcomes durable

- **Existing design:** `PolicyOperation` is attached to `PolicyLease`; `AuditEvent` is a general event record. `ClassroomSession` has a single state and `endedAt`.
- **Confirmed requirement:** BR06 requires idempotent class/media operations; BR07 requires stale-action protection; F08/F13 require access/media closure with unresolved recovery visible. F07/F13 distinguish “ended class” from policy restoration.
- **Problem or limitation:** Policy operation rows cannot safely represent media-control or participant operations without weakening their lease-specific meaning. Audit events record what happened but do not inherently store pending work, completion checkpoints, or a replayable result. Session state alone cannot capture separate app/media closure and policy restore outcomes.
- **Proposed improvement:** First decide whether all non-policy actions truly need durable retry/result replay. If yes, consider a distinct session/class operation journal linked to `ClassroomSession` (and optionally a participant/publication target), containing stable operation identity, action, requested version, progress/result, and timestamps. Keep `PolicyOperation` policy-specific. If only one current publication state is needed, a bounded current operation/version on `ClassroomSession` may be sufficient for media controls, while `AuditEvent` remains historical. In either option, record class/media closure separately from lease restoration.
- **Reasoning:** The existing entities cannot adequately hold both durable policy operations and independently retryable class/media work without confusing responsibilities. A separate operation entity is justified only if restart-safe idempotency is confirmed for those class operations; it is not an arbitrary general-purpose table.
- **Requirements/workflows affected:** T02/T06, NAC06/NAC10–NAC13, F07–F08/F13–F15, BR06–BR08/BR11–BR12, TC-RECOVERY.
- **Advantages / disadvantages:** Supports safe retry and clear unresolved states across backend restarts; avoids conflating audit with a work queue. An operation journal adds lifecycle, retention, concurrency, and cleanup complexity. The team must define which actions require durable replay and when records can be deleted.

### Finding 4 — Tighten policy version, scope, and lease invariants

- **Existing design:** Versioned profiles; a lease selects a version and stores prior/desired state; only one active lease per scope is proposed.
- **Confirmed requirement:** NAC06 requires restoration of the previous policy; NAC10 requires actual enforcement status; NAC12–NAC13 require emergency restore/expiry; BR09–BR10 separate saved profile, requested apply, verified enforcement, and owned changes.
- **Problem or limitation:** A saved profile version is not necessarily the actual effective state before application. The current design does not explain profile immutability, scope approval, adapter capability limits, conflict detection, or how to identify ClassroomCast-owned changes without overwriting IT changes.
- **Proposed improvement:** Define immutable referenced policy versions; distinguish selected/desired version from adapter-observed effective state; define what the lease snapshots/owns and how external drift is detected; enforce active-lease exclusivity transactionally if D06 retains it. Keep secret values outside ordinary model data and use only a protected reference where needed.
- **Reasoning:** This refines the existing policy entities to support the documented apply/verify/restore workflow without adding entities. It also avoids treating “profile selected” or “adapter accepted” as “verified.”
- **Requirements/workflows affected:** NAC01–NAC08, NAC10, NAC12–NAC13, NAC16–NAC18, F09–F11/F13–F15, BR09–BR10/BR12–BR14.
- **Advantages / disadvantages:** Better safe rollback, scope isolation, truthful status, and reproducible policy history. Exact snapshot format and drift handling depend on adapter/network capabilities and may make restoration more involved; these choices are not technology decisions for this review.

### Finding 5 — Complete authorization and audit relationships without assuming a role schema

- **Existing design:** `User.role(s)` and `EnforcementScope` exist; `AuditEvent` has actor/scope/session fields, but there are no explicit role-to-scope grant or event relationships in the ERD.
- **Confirmed requirement:** NAC16 restricts policy management to authorized administrators; TCH permissions are class-owned; NAC11 records administrator actions and timestamps. The role model says roles do not automatically grant network scope.
- **Problem or limitation:** A bare role does not express which enforcement scopes a principal may operate. Unspecified audit actor references cannot reliably distinguish human users from system/expiry actions, and a polymorphic `session/scope` field can be difficult to enforce referential integrity on.
- **Proposed improvement:** Document an explicit authorization lookup and event-reference contract before schema selection. If many-to-many, independently revocable user-to-scope grants are approved, evaluate a join/assignment entity then; otherwise do not create one by assumption. Define typed human/service actor and unambiguous resource references for events, with secret-free audit fields.
- **Reasoning:** `User` role and `EnforcementScope` capability data alone cannot demonstrate scoped authorization when a user can act on only assigned scopes. However, the grant storage mechanism and SYS/NET responsibility remain pending D01/D15.
- **Requirements/workflows affected:** NAC11, NAC16–NAC17, T01/T06, F04/F08–F10/F13–F15, AC-AUTH/TC-AUTH.
- **Advantages / disadvantages:** Makes access checks and audit queries traceable and testable. Additional assignment relationships and actor/resource references increase schema and authorization complexity; storing excessive actor/device detail would conflict with privacy goals.

### Finding 6 — Bound retention and defer optional-feature data models

- **Existing design:** The model says audit excludes browsing history; there are no schedule, materials, group-targeting, or participation-history entities.
- **Confirmed requirement:** NAC19 minimizes browsing-history collection. Schedules/import-export and materials are Should; group policies, participation, and session history are Could. D13/D16/D17 leave retention and optional feature scope unresolved.
- **Problem or limitation:** No agreed retention/deletion lifecycle exists for users, participants, audit events, policy snapshots, or completed operations. Treating every optional item as a table now would add unsupported scope and possibly personal data.
- **Proposed improvement:** Set retention/access/deletion rules for existing entities before implementation. Do not add optional feature entities now. If a Should/Could feature is accepted later, first identify its required data and access rules, then decide whether an existing entity can support it or a new one is genuinely needed.
- **Reasoning:** The project calls for minimal collection and explicitly marks those features lower priority; the core model does not need tables for features that may not be delivered.
- **Requirements/workflows affected:** NAC11/NAC19, F15/F16–F18, D13/D16/D17, TC-PRIVACY.
- **Advantages / disadvantages:** Limits data exposure and avoids premature schema scope. Deferred features would need an additional design pass if approved; retention requirements may constrain audit/recovery history.

## 7. Unresolved questions requiring team discussion

1. **D01/D14 — User and role lifecycle:** Are accounts always required for teachers and administrators? How are multiple roles granted/revoked, and who restores the last administrator account?
2. **D02 — Admission:** Which code-required modes are supported/default? What are pending request timeout/cancellation and seat reservation rules?
3. **D03 — Identity and blocking:** Is a participant anonymous, session-scoped, or assigned a durable identity? What class/session duration does a block cover, and what can be guaranteed after browser data is cleared?
4. **D04/D05 — Class start and policy failure:** Which explicit action opens the class or triggers a policy lease? May a class proceed when restrictions are not verified, and who can authorize an override?
5. **D06/D07/D15 — Scope and profile authority:** Can two classes share a scope? How are scope grants recorded, who approves a policy version for a scope, and how do rule precedence/exceptions work?
6. **D08/D09 — Publication semantics:** What does pause do to screen/audio/capture? Which browser/OS/source combinations are supported? Is one current publication per class sufficient?
7. **F07/F08/F13 — Idempotency scope:** Which class/media/participant actions must resume after restart and return prior results? Is a durable operation journal required beyond policy operations?
8. **D11 — Recovery:** What are expiry, retry, timeout, and pending-restoration rules? When may an unresolved lease be released?
9. **D13 — Retention/privacy:** Who can inspect participant and audit data, what identifiers are retained, and when are sessions, operation records, snapshots, and events deleted?
10. **Optional scope:** Are schedules, materials, group targeting, or session history approved? If yes, what exact requirements should their data model satisfy?
11. **Database feasibility:** Which database engine and transaction/isolation guarantees are acceptable for atomic final-seat admission and one-active-lease-per-scope enforcement? The current design presents options, not a decision.

## 8. Recommended next steps

1. Resolve the identity/admission, class-start/policy-failure, scope-authorization, pause, recovery, idempotency, and retention decisions above with the responsible teacher/network owner.
2. Update the conceptual ERD and entity definitions only after decisions are recorded. Keep the eight existing entity names; treat any additional operation/grant model as conditional and document its purpose and alternatives.
3. Specify state transitions and invariants for `ClassroomSession`, `Participant`, `PolicyLease`, and `PolicyOperation`, including separate class/media closure and policy-restoration outcomes.
4. Define the transaction/concurrency guarantees needed for final-seat admission and active-lease exclusivity, then evaluate database options without presuming an engine.
5. Review the revised model against F04–F08 and F13–F15, including the race/failure cases in TC-ADM05/06, BR06–BR12, and TC-RECOVERY.
6. Agree data access, secret-reference handling, audit fields, and deletion/retention rules; verify that no browsing history or raw tokens are collected unnecessarily.
7. Only after owner review, decide whether to update the canonical design document. This report does not authorize application changes, Prisma changes, migrations, or implementation.
