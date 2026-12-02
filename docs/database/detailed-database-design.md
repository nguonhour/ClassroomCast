# ClassroomCast detailed conceptual database design

**Document status:** Proposed conceptual design; no implementation claim.
**Scope:** Database and ERD documentation only.
**Database engine / ORM:** Not selected by this document.

**Attribute status legend:** Existing attribute, Agreed extension, Proposed attribute, or Unresolved decision. The status is stated in the attribute notes or section text; a Proposed attribute is not an approved physical column.

## 1. Document Overview

### Purpose

This document improves the existing ClassroomCast conceptual database model while preserving every existing entity: `User`, `ClassroomSession`, `Participant`, `PolicyProfile`, `PolicyVersion`, `EnforcementScope`, `PolicyLease`, `PolicyOperation`, and `AuditEvent`.

### Scope

The design covers class lifecycle, participant admission and connectivity, broadcast publication state, durable recovery operations, scoped network policy, policy restoration, and audit attribution.

### Source documents

- [Conceptual database design](README.md)
- [Historical database design review](database-design-review.md)
- [Original requirements and workflows](../../classroomcast_v1/REQUIREMENTS-AND-ACTIVITIES.md)
- [Functional requirements](../requirements/functional-requirements.md)
- [Business rules](../requirements/business-rules.md)
- [Use cases](../requirements/use-cases.md)
- [System workflows](../architecture/02-system-workflows.md)
- [API design](../architecture/05-api-design.md)
- [Security design](../architecture/06-security-design.md)

### Design assumptions and limitations

- This is a logical data model, not a migration or physical schema.
- No database engine, ORM, or storage data types are finalized.
- A confirmed requirement is not made more specific merely by a proposed attribute.
- Agreed decisions below are incorporated; unresolved values remain explicitly unresolved.
- Finding 6 is intentionally not finalized.

## 2. Database Design Principles

1. **Preserve existing responsibilities.** Classroom state, participant state, publication state, policy state, and audit history remain separate.
2. **Store operational truth, not remote activity.** Live media stays in the SFU. The database stores ownership, state, versions, results, and recovery intent.
3. **Use durable intent for important operations.** An API acknowledgement or browser action is not sufficient evidence that a backend/SFU/policy mutation completed.
4. **Represent current state separately from evidence.** Requested, accepted, observed, and verified policy states must not be conflated.
5. **Enforce resources and transitions at the backend.** UI visibility is not authorization.
6. **Keep student data minimal.** A classroom-specific participant reference is sufficient for current scope; no global student identity or global blocklist is assumed.
7. **Separate work from history.** Operation records support retries and resume; audit records document historical actions.
8. **Do not store secrets or live browsing evidence.** Store protected secret references and minimal outcome evidence only.

## 3. Entity Overview

| Entity | Responsibility | Status |
|---|---|---|
| `User` | Human actor identity, roles, and privileged resource ownership. | Existing |
| `ClassroomSession` | Classroom lifecycle, joining information, owner, SFU room, publication state/version, and closure outcomes. | Existing, extended |
| `Participant` | Classroom-specific request/admission, connection, block, and last-seen state. | Existing, refined |
| `PolicyProfile` | Reusable policy container. | Existing |
| `PolicyVersion` | Immutable named policy contents. | Existing |
| `EnforcementScope` | Authorized adapter/network target and capabilities. | Existing |
| `PolicyLease` | Temporary policy ownership, baseline/owned changes, overall lifecycle, expiry, and restoration. | Existing, refined |
| `PolicyOperation` | Durable and retryable network-policy operation intent/evidence. | Existing |
| `AuditEvent` | Historical actor/action/resource/outcome record. | Existing |
| Proposed scope grant | Associates a user and an enforcement scope for scoped administrator authorization. | Proposed, name not finalized |
| Proposed `Role` | Fixed list of application roles: SYS, TCH, NET. | Proposed, in development schema |
| Proposed `UserRole` | Assigns a role to a user, with grant and revocation history. | Proposed, in development schema |
| Proposed `AuthSession` | Server-side login session for a staff `User`, revocable on logout or deactivation. | Proposed, in development schema |
| Proposed class operation journal | Makes important class/media/participant operations restart-safe. | Proposed, name not finalized |
| Proposed class operation step | Records completed, failed, and unfinished checkpoints for a class operation. | Proposed, name not finalized |

## 4. Detailed Entity Definitions

### `User`

**Purpose:** Represents an authenticated human application actor and the identity used for ownership and audit attribution.

**Real-world example:** Teacher A creates Class 101. Administrator A applies an approved policy to Scope S1.

**Existing attributes:** `id`. **Proposed attributes:** `username` and `passwordHash`, for local sign-in.

**Account model:** Local sign-in with a username and password is proposed because the system must work without internet: no external identity provider or email delivery is available. Account creation, provisioning, account deactivation, and password reset remain unresolved (D01, D14). Roles are proposed as separate `UserRole` records rather than as a `User` attribute.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Stable human actor key | `usr-42` | Yes | Primary key. |
| `username` | Name the user types to sign in | `sokha.teacher` | Yes | Proposed attribute. Unique. Stored in lowercase so that `Sokha` and `sokha` are the same account. Not a student identifier. |
| `passwordHash` | Slow, salted hash of the user's password | Argon2id hash string | Yes | Proposed attribute. The hash string carries its own salt and parameters. The plaintext password is never stored, logged, or returned by any API. |

**Relationships:** Owns classroom sessions. May hold proposed role assignments through `UserRole` and proposed login sessions through `AuthSession`. May receive scope grants for policy administration.

**Lifecycle/workflow:** A user is created with a username and password hash. Changing the password replaces `passwordHash`. Deactivation, password reset, and the first SYS account are unresolved (D01, D14). The relationship to class ownership and proposed scoped authorization is retained conceptually.

**Business rules:** No account attribute may be treated as finalized. Only staff accounts are `User` records; students never have a username or password (D03). Sign-in failures return the same message whether the username or the password was wrong. An administrator role, if introduced later, must remain separate from enforcement-scope grants.

### `ClassroomSession`

**Purpose:** Represents the class lifecycle independently from participant admission and media publication.

**Real-world example:** Teacher A starts Class 101 and later stops broadcasting. The classroom remains open; students stay admitted.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Stable session key | `cls-101` | Yes | Primary key. |
| `teacherId` | Owning teacher | `usr-42` | Yes | Foreign key to `User`. |
| `joinCodeHash` | Protected join-code verification value | Hash, not code | Yes while joining | Store a protected verifier, not the raw code. |
| `classroomState` | `Created`, `Open`, `Ending`, `Ended` | `OPEN` | Yes | Proposed state names; not an implementation enum. |
| `openedAt` | When the classroom opened | Timestamp | Optional | Meaning of opened must be defined consistently with create versus start decisions. |
| `endedAt` | When application/media closure became terminal | Timestamp | Optional | Does not imply policy restoration succeeded. |
| `mediaRoomId` | Reference to the SFU room | `livekit-101` | Optional until media setup | Do not store media transport content. |
| `publicationState` | Current publication state | `BROADCASTING` | Proposed | Separate from classroom state. |
| `publicationVersion` | Monotonic/current publication revision | `7` | Proposed | Identifies stale responses and prevents an old operation reviving a replaced stream. |
| `mediaClosureOutcome` | Verified application/media closure outcome | `VERIFIED` or `UNRESOLVED` | Proposed | Supports end-class closure independently from policy. |
**Relationships:** Owned by `User`; contains `Participant`; may request `PolicyLease`; may be linked to proposed class operations and audit events.

**Lifecycle/workflow:** Created, opened, operated, moved to `Ending`, then `Ended` only after application/media closure is verified. Broadcasting can start and stop independently while the class remains open.

**Business rules:** An ended or ending classroom rejects new admission and publication. Stopping publication does not revoke admitted participants. `endedAt` and media closure are separate from policy restoration. `policyRestorationOutcome` is not part of this entity; restoration status is derived from related `PolicyLease` records.

### `Participant`

**Purpose:** Holds the classroom-specific relationship and state for a student join request or admitted participant.

**Real-world example:** A student joins Class 101, waits for approval, becomes admitted, disconnects, reconnects, and later is blocked for the lifetime of Class 101.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Classroom participant record key | `part-88` | Yes | Primary key. |
| `sessionId` | Classroom containing the participant | `cls-101` | Yes | Foreign key. |
| `identityReference` | Minimal classroom-specific participant reference or token reference | Random join-instance ID | Proposed attribute | It may support browser refresh/reconnect and block/removal enforcement for the current classroom. |
| `admissionState` | Participant membership/request state: `PENDING`, `ADMITTED`, `REJECTED`, `REMOVED`, or `BLOCKED` | `ADMITTED` | Agreed extension | Blocking is represented as `BLOCKED`, not by a separate `blockState`. |
| `connectionState` | Current reachability/viewing state: `CONNECTED` or `DISCONNECTED` | `DISCONNECTED` | Agreed extension | Loss of connection does not change `admissionState`. |
| `blockedAt` | When the classroom-scoped block was recorded | Timestamp | Proposed attribute | Optional; required only if block decision evidence is retained. |
| `lastSeenAt` | Last observed application reachability | Timestamp | Existing attribute | Operational evidence; not browsing history. |
| `decisionReference` | Teacher decision operation or audit reference | Operation/audit ID | Proposed attribute | Useful only if decision attribution is retained. |

**Relationships:** Belongs to one `ClassroomSession`. May be targeted by proposed class operations and audit events.

**Lifecycle/workflow:** A join can create or update this record. Approval and rejection change only admission state. A disconnect changes connection state only. Removal or blocking invalidates current admission and media access. Reconnect rechecks class, admission, removal/block state, and issues no bypassing grant.

**Identity mechanism:** The exact browser storage/cookie/token mechanism is unresolved. A classroom-specific reference could allow refresh or temporary reconnection without a global student identity. If browser storage is cleared, the system must decide whether the new join attempt is a new classroom-specific participant or whether the existing block/admission can be matched through an approved stronger identifier. No permanent global identity is assumed.

**Business rules:** Admission and connectivity are independent. A valid code is not admission. `ADMITTED` and `BLOCKED` are never simultaneously valid because blocking is an admission state. `BLOCKED` remains effective after disconnection/reconnection. A block lasts for the lifetime of the classroom and does not affect another classroom. The participant ID must not be reused as a global identity or global block key.

**Valid state combinations:**

| Admission state | Connection state | Meaning |
|---|---|---|
| `ADMITTED` | `CONNECTED` | Admitted and currently connected |
| `ADMITTED` | `DISCONNECTED` | Admission remains valid; participant is temporarily disconnected |
| `PENDING` | `CONNECTED/DISCONNECTED` | Join request exists; no admitted grant |
| `BLOCKED` | `DISCONNECTED` | Block is effective and media cleanup has been observed |
| `BLOCKED` | `CONNECTED` | Block is recorded while external media revocation is still pending |
| `REMOVED` | `CONNECTED/DISCONNECTED` | Removal is recorded; external media revocation may or may not yet be verified |
| `REJECTED` | `CONNECTED/DISCONNECTED` | Request rejected; no viewing grant should remain |

A `REJECTED`, `REMOVED`, or `BLOCKED` participant must not become connected again through the application. `DISCONNECTED` must not be inferred merely because admission state changed; it is separate evidence that media/SFU cleanup has completed.

### `PolicyProfile`

**Purpose:** Provides a named reusable container for policy versions.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Profile key | `exam-policy` | Yes | Primary key. |
| `name` | Human-readable profile name | `Exam Mode` | Yes | Non-unique display name unless chosen. |
| `lifecycleState` | Active/deprecated status | `ACTIVE` | Proposed | No requirement to delete historical versions. |

**Relationships:** Has zero or many `PolicyVersion` records until the creation workflow is settled. The creation workflow has not established whether an empty profile is allowed or profile and first version are always together. Owner/creator attribution is not required by the current core model.

**Lifecycle/workflow:** An administrator edits a profile and creates a new version. Saving a profile is not applying a policy.

**Business rules:** New versions may replace the current desired version for future applications; they must not change an already-applied version.

### `PolicyVersion`

**Purpose:** Stores an immutable policy configuration version.

**Real-world example:** Exam Mode Version 1 remains attached to Classroom 1 after Version 2 is created.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Immutable version key | `exam-v1` | Yes | Primary key. |
| `profileId` | Owning profile | `exam-policy` | Yes | Foreign key. |
| `versionNumber` | Human/order identifier | `1` | Yes | Unique within the profile. |
| `contentReference` | Reference to rule content | Config object/storage key | Yes | Exact storage mechanism is not selected. |
| `defaultAction` | Default allow/deny behavior | `ALLOW` | Proposed content field | May be normalized or stored in version content. |
| `createdAt` | Creation timestamp | Timestamp | Yes | Immutable history evidence. |
| `createdByReference` | Typed human/service/system creator reference | `usr-12` or `system-policy-importer` | Proposed attribute | Only retain this if creator attribution is approved. A human reference may use `User` by foreign key; system/service creation requires fixed typed identities, not fake users. |

**Relationships:** Belongs to one profile and may be selected by policy leases.

**Business rules:** Applied versions are immutable. Editing a profile creates a new version. Leases refer to a specific version rather than silently referring to the mutable profile.

### `EnforcementScope`

**Purpose:** Identifies an authorized network target, adapter capabilities, and secret reference.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Scope key | `scope-campus-a` | Yes | Primary key. |
| `adapterType` | Approved enforcement adapter | Logical adapter name | Yes | Do not assume a product implementation. |
| `networkSelector` | Authorized target identifier | Configured network zone | Yes | Meaning depends on approved integration. |
| `capabilityReference` | Supported operations/matching capability | Capability configuration | Proposed | Prevent unsupported claims. |
| `secretReference` | Reference to protected adapter credential | Key-vault/configuration reference | Optional | Never store plaintext credentials. |
| `authorizationState` | Provisioned/disabled state | `AUTHORIZED` | Proposed | Infrastructure authorization remains external. |

**Relationships:** Can have many grants and many policy leases over time. One lease can be active at a time.

**Business rules:** Scope authorization is separate from an administrator's role. Scope access must be rechecked. Different scopes may operate simultaneously.

### Proposed `UserScopeGrant` / scope-grant junction

**Purpose:** Represents independent administrator-to-network-scope authorization for one or many scopes.

**Why necessary:** `User.role(s)` cannot express “administrator A may act on Scope S1 but not Scope S2,” while one scope may be managed by many administrators.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Grant record key | `grant-17` | Yes | Optional surrogate key. |
| `userId` | Authorized user | `usr-12` | Yes | Foreign key to `User`. |
| `scopeId` | Authorized scope | `scope-campus-a` | Yes | Foreign key to `EnforcementScope`. |
| `grantState` | Active/revoked | `ACTIVE` | Yes | Supports revocation. |
| `grantedAt` | Grant timestamp | Timestamp | Yes | Audit evidence. |
| `revokedAt` | Revocation timestamp | Timestamp | Optional | Supports historical grant evidence. |

**Relationships:** Many users can grant to many scopes through this junction.

**Lifecycle/workflow:** Scope authority is created, checked, and revoked by the approved administrator process.

**Business rules:** Revoke affects new operations. Existing worker operations must recheck scope authority and cannot continue outside their grant if policy decides so. This is a proposed entity, not a final physical table.

### Proposed `Role`

**Purpose:** Lists the application roles a user can be assigned.

**Real-world example:** The `TCH` row is named "Teacher". Every teacher assignment in `UserRole` points to it.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Role key | `role-tch` | Yes | Primary key. |
| `code` | Stable role code: `SYS`, `TCH`, or `NET` | `TCH` | Yes | Unique. Backend authorization checks use the code, not the display name. |
| `name` | Display name | `Teacher` | Yes | From the [role model](../requirements/roles-and-permissions.md#1-role-model). |

**Relationships:** One `Role` is referenced by zero or many `UserRole` records.

**Lifecycle/workflow:** The three rows are reference data created with the schema. They are not created, renamed, or deleted through the application.

**Business rules:** `STU` is excluded because students are classroom-specific `Participant` records, not `User` accounts (D03). Adding a role requires a design change, because each role's permissions are fixed in the [permission matrix](../requirements/roles-and-permissions.md#2-permission-matrix) and enforced in backend code. No permission table is proposed. This is a proposed entity; it exists in the development schema but is not approved.

### Proposed `UserRole`

**Purpose:** Records which application roles a user holds, who assigned or revoked each role, and when.

**Why necessary:** The [roles and permissions](../requirements/roles-and-permissions.md) model lets one account hold several explicitly assigned roles, requires each assignment to be recorded with actor, target, and timestamp, supports revocation, and forbids removing the last recoverable SYS account. A single role attribute on `User` cannot hold several roles, and a plain list of roles cannot show who granted or revoked a role or when.

**Real-world example:** System Administrator S grants the Teacher role to user T. A year later S revokes it. The revoked record remains as history, and T can no longer create classes.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Role assignment key | `role-7` | Yes | Primary key. |
| `userId` | User holding the role | `usr-42` | Yes | Foreign key to `User`. |
| `roleId` | Assigned role | `role-tch` | Yes | Foreign key to `Role`. |
| `grantState` | `ACTIVE` or `REVOKED` | `ACTIVE` | Yes | Matches the proposed scope grant. |
| `grantedAt` | When the role was assigned | Timestamp | Yes | Assignment evidence. |
| `grantedById` | User who assigned the role | `usr-1` | Optional | Foreign key to `User`. Empty only for the initial SYS account; the bootstrap mechanism is unresolved (D14). |
| `revokedAt` | When the role was revoked | Timestamp | Optional | Set only when `grantState` is `REVOKED`. |
| `revokedById` | User who revoked the role | `usr-1` | Optional | Foreign key to `User`. Set only when revoked. |

**Relationships:** Many `UserRole` records belong to one `User` through `userId` and to one `Role` through `roleId`. `grantedById` and `revokedById` are optional references to the acting `User`. A user may hold zero or many roles, and may hold the same role again after a revocation.

**Lifecycle/workflow:** A SYS user assigns a role through the agreed approval process, creating an `ACTIVE` record. Revocation sets `grantState` to `REVOKED`, `revokedAt`, and `revokedById`; the record is not deleted. Assigning the role again creates a new record.

**Business rules:**

- At most one `ACTIVE` record may exist for the same `userId` and `roleId`. The development schema enforces this with a partial unique index.
- Revoking a role affects new privileged requests; each request rechecks active roles at the backend.
- The last `ACTIVE` `SYS` assignment held by a recoverable account must not be revoked.
- A role grants no resource by itself. Teachers act only on owned classes. The `NET` role does not grant any enforcement scope; scope access still requires an active scope grant.
- Roles combine only within their authorized resource scopes. Holding `SYS` does not imply `TCH` or `NET`.
This is a proposed entity; it exists in the development schema but is not approved.

### Proposed `AuthSession`

**Purpose:** Records a signed-in staff user's login session so the backend can identify the requester on each request and end the session on logout, expiry, or account deactivation.

**Why necessary:** The [API design](../architecture/05-api-design.md) requires the backend to derive the authenticated requester on the server. AC-AUTH requires role removal to affect new privileged requests, and the permission matrix allows users to be deactivated. A server-side session can be revoked immediately; a stateless token stays valid until it expires. Sessions are kept in the database rather than Redis because the development Redis runs without persistence, so a Redis restart would sign out a teacher during a class.

**Real-world example:** Teacher T signs in at 08:00 and gets a session cookie. At 09:30 a System Administrator deactivates T's account. All of T's sessions are revoked, and T's next request is rejected.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Session record key | `ses-301` | Yes | Primary key. Not the session token. |
| `userId` | Signed-in user | `usr-42` | Yes | Foreign key to `User`. |
| `tokenHash` | Hash of the session token | SHA-256 hash | Yes | Unique. The raw token exists only in the browser's httpOnly cookie and is never stored or logged. |
| `createdAt` | When the session started | Timestamp | Yes | Sign-in time. |
| `expiresAt` | Absolute session end | Timestamp | Yes | Lifetime value is unresolved (D01). |
| `lastSeenAt` | Last authenticated request | Timestamp | Optional | Supports an idle timeout if one is approved. |
| `revokedAt` | When the session was ended early | Timestamp | Optional | Set on logout, account deactivation, or forced sign-out. |

**Relationships:** Many `AuthSession` records belong to one `User` through `userId`. A user may have zero or many sessions, for example on two devices.

**Lifecycle/workflow:** A successful sign-in creates a session with a new random token and stores only its hash. Each request hashes the cookie token, finds the session, and accepts it only if it is not revoked and not expired. Logout sets `revokedAt`. Deactivating a user revokes all of that user's open sessions.

**Business rules:**

- Only staff `User` accounts have auth sessions. Students are classroom-specific `Participant` records and do not use this entity (D03).
- A session proves identity only. Roles are read from `UserRole` and class ownership is checked on every request; nothing about roles or permissions is cached in the session.
- Revoked and expired sessions are never reactivated; signing in again creates a new session.
- No IP address, device, or user-agent data is stored unless approved under D13.
- Sign-in credentials are not part of this entity. A session is created only after the proposed `User.username` and `User.passwordHash` are verified.

This is a proposed entity; it exists in the development schema but is not approved.

### `PolicyLease`

**Purpose:** Tracks a temporary policy application for a specific session and scope and preserves enough ownership/restoration information to reconcile and retry safely.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Lease key | `lease-55` | Yes | Primary key. |
| `scopeId` | Enforcement scope | `scope-campus-a` | Yes | Foreign key. |
| `sessionId` | Classroom owning the temporary policy | `cls-101` | Yes | Foreign key. |
| `desiredPolicyVersionId` | Selected immutable policy version | `exam-v1` | Yes | Foreign key to `PolicyVersion`. |
| `originalConfigurationReference` | Reference to the configuration observed before ClassroomCast changes | Baseline snapshot/reference | Yes before mutation | A complete snapshot alone is not proof of safe ownership or restoration. |
| `ownedChangesReference` | Reference to changes attributable to ClassroomCast | Owned rule identifiers/configuration | Yes before mutation | Used to avoid removing school IT changes. |
| `desiredState` | Overall desired effective policy | Exam restrictions | Proposed summary | The selected immutable version is the canonical desired configuration; this summary must not duplicate version contents. |
| `leaseState` | Overall temporary-policy lifecycle: Applying, Verified, Degraded, Restoring, Restored, or Unresolved | `VERIFIED` | Agreed lifecycle | Exact state names remain proposed. |
| `lastOperationId` | Primary key of the latest `PolicyOperation` record that advanced the overall lease state | `p-op-304` | Proposed foreign key | References `PolicyOperation.id`. It does not reference `PolicyOperation.operationId`, which is the idempotency key. This summary field must not replace operation records. |
| `expiresAt` | Required temporary expiry time | Timestamp | Required for temporary leases | Exact schedule and missed-run behavior remain unresolved. |

**Relationships:** Belongs to one scope and one class; selects one immutable version; has policy operations.

**Lifecycle/workflow:** Persist intent/baseline/owned-change data before external mutation. Apply, observe, verify, expire, restore, and reconcile as separate stages.

**Responsibility boundary:** The lease owns the overall temporary-policy relationship and restoration lifecycle. Individual requested/accepted/observed/verified evidence belongs to `PolicyOperation`. A lease summary may show overall state or derive it from operations, but must not maintain a second independent copy of individual operation evidence.

**Business rules:** Only one active lease may exist per scope. A second classroom requesting that scope is rejected or queued until release. Restore only owned changes and reconcile external drift. An adapter acceptance is not verification.

**Active-state rule:** `Applying`, `Verified`, `Degraded`, `Restoring`, and `Unresolved` remain active and keep the scope occupied because ClassroomCast-owned changes may still exist or cannot be safely reconciled. `Restored` releases the scope only after restoration is verified and no unresolved owned changes remain. `Degraded` or `Unresolved` must not be released solely because the classroom ended.

**Expiry design:** The existing workflows support expiry as a trigger rather than proof of completion. When `expiresAt` is reached, a recovery worker should create or resume a `PolicyOperation` with action `RESTORE` and retain the lease as `Restoring`; expiry itself does not mean restoration succeeded. The exact action naming and trigger record are proposed. A separate action name may be used when the team needs to distinguish manual restoration from expiry-triggered restoration, but the current requirements do not require a separate entity.

### `PolicyOperation`

**Purpose:** Provides durable, policy-specific operation intent and result so apply/restore work can retry safely after a restart.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Operation record key | `p-op-301` | Yes | Primary key. |
| `leaseId` | Policy lease being operated | `lease-55` | Yes | Foreign key. |
| `operationId` | Stable caller/replay identity | Idempotency key | Yes | Unique with the agreed requester and intent. |
| `action` | Apply, verify, restore, emergency disable | `RESTORE` | Yes | Policy-specific only. |
| `triggerType` | Source of the action: manual, class end, expiry, emergency, or recovery | `EXPIRY` | Proposed | Expiry reaches `expiresAt` but does not prove restoration completed. |
| `requesterReference` | Human or approved service request identity | User/worker identity | Yes | Fixed service ID is allowed. |
| `requestedState` | Requested policy intent | `RESTORE_BASELINE` | Proposed | Explicit. |
| `adapterAcceptedState` | Adapter acknowledgment | `ACCEPTED` | Proposed | Not evidence of enforcement. |
| `observedState` | Read-back result | `OBSERVED` | Proposed | Include evidence reference if approved. |
| `verifiedState` | Verified effective result | `VERIFIED` | Proposed | Include scope/time/limitations. |
| `resultState` | Pending, Completed, Failed, Unresolved | `UNRESOLVED` | Yes | Honest unknown states remain unresolved. |
| `retryCount` | Durable attempt count | `2` | Proposed | Retry ceilings remain unresolved. |
| `verificationAt` | Last verification timestamp | Timestamp | Optional | Verification evidence. |

**Relationships:** Many operations belong to one lease.

**Lifecycle/workflow:** Create intent before mutation, update acceptance/observation/verification after external responses, return the stored outcome for a repeated completed operation, and resume unfinished operations after restart.

**Business rules:** The same operation identity with a different intent is rejected. Completed operations are not repeated merely because a browser retries. Unknown external state remains unresolved.

### Proposed `ClassOperation` / class-operation journal

**Purpose:** Provides restart-safe progress and idempotency for important class, publication, admission removal, and blocking operations.

**Why necessary:** `PolicyOperation` is dedicated to policy; `AuditEvent` is historical. Neither stores enough progress state to resume unfinished class/media operations and distinguish a completed step from a repeated mutation.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Journal record key | `c-op-901` | Yes | Primary key. |
| `operationId` | Stable operation identity | Idempotency key | Yes | Unique with requester and intent. |
| `sessionId` | Target classroom | `cls-101` | Yes | Foreign key. |
| `participantId` | Participant target when applicable | `part-88` | Optional | Removal/block/approval target. |
| `publicationTarget` | Publication generation/room target | `publication-v7` | Optional | Used for stale-response protection. |
| `requesterReference` | Human or approved service identity that requested the operation | `usr-42` or `class-recovery-worker` | Agreed extension | Fixed system/service identities are not fake `User` records. |
| `action` | End, Start, Stop, Remove, Block, etc. | `STOP_PUBLICATION` | Yes | Do not confuse with policy actions. |
| `requestedVersion` | State/publication version at request time | `7` | Optional for publication | Prevents stale responses. |
| `progressState` | Requested, Mutating, Verified, Unresolved | `MUTATING` | Yes | Independent checkpoints are allowed. |
| `resultState` | Success, Denied, Failed, Unresolved | `UNRESOLVED` | Yes | No success-shaped fallback. |
| `startedAt` | Operation start time | Timestamp | Yes | Recovery evidence. |
| `completedAt` | Terminal verification time | Timestamp | Optional | Null until terminal. |
| `updatedAt` | Last durable state update | Timestamp | Yes | Supports crash recovery. |

**Relationships:** Every `ClassOperation` belongs to exactly one `ClassroomSession`. A classroom may have zero or many class operations. `participantId` is optional: a class operation may target zero or one `Participant`, and a participant may be targeted by zero or many class operations.

**Lifecycle/workflow:** Create intent before external work, record checkpoints during media/admission/SFU mutations, verify outcomes, and resume only unfinished steps after restart.

**Business rules:** The operation is scoped to requester, class, action, target, and relevant version. A repeated completed operation returns the prior result. Stale responses cannot mutate newer publication or class state.

**Checkpoint analysis:** `progressState` is an overall summary only. A separate proposed `ClassOperationStep` record is justified when multi-step recovery must distinguish exactly which steps completed. It would contain:

- Stable operation relationship.
- Ordered step key, such as `MARK_ENDING`, `STOP_BROADCAST`, `REVOKE_MEDIA`, `VERIFY_MEDIA_CLOSURE`, or `MARK_ENDED`.
- Step state: `PENDING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, or `UNRESOLVED`.
- Optional external/SFU evidence reference.
- Start, completion, and update timestamps.

The proposed step entity would be recovered by reading pending/in-progress steps after a backend restart. Failed steps can remain unresolved or retry according to their own outcome; completed steps must not be repeated blindly. This is necessary for multi-step operations with independently verifiable external effects. It is a proposed entity, not an approved table.

### Proposed `ClassOperationStep`

**Purpose:** Records individual checkpoints and externally verifiable outcomes for a proposed class/media/participant operation.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Step record key | `c-step-12` | Yes | Primary key. |
| `classOperationId` | Parent class operation record | `c-op-901` | Yes | Foreign key to proposed `ClassOperation.id`, not `ClassOperation.operationId`. |
| `stepOrder` | Execution/recovery sequence | `3` | Yes | Supports deterministic restart. |
| `stepKey` | Stable named step | `VERIFY_MEDIA_CLOSURE` | Yes | Identifies reusable recovery behavior. |
| `stepState` | Pending, in progress, completed, failed, or unresolved | `COMPLETED` | Yes | Agreed concept; exact state names proposed. |
| `resultState` | Verified result or failure/unresolved evidence | `VERIFIED` | Proposed | Separate from the overall operation state. |
| `externalReference` | SFU/adapter/evidence reference | Room-verification ID | Optional | Do not store media transport content. |
| `startedAt` | Step start | Timestamp | Optional | Set when work begins. |
| `completedAt` | Terminal step time | Timestamp | Optional | Set only for a terminal step state. |
| `updatedAt` | Last step update | Timestamp | Yes | Supports crash recovery. |

**Relationships:** Many proposed `ClassOperationStep` records belong to exactly one proposed `ClassOperation` through `classOperationId`, which references `ClassOperation.id`. The idempotency key `ClassOperation.operationId` is not a foreign key.

**Lifecycle/workflow:** Insert or initialize known steps, persist step state before external work, update completion/verification afterwards, and resume only unfinished retryable steps after restart.

**Business rules:** Completed steps are not repeated. Failed or unresolved steps remain visible and require explicit retry/recovery rules. Step order is a recovery aid, not proof that external effects are complete.

### `AuditEvent`

**Purpose:** Records historical actor/action/resource/outcome evidence. It is not a task queue.

| Attribute | Meaning | Example | Required? | Notes |
|---|---|---|---|---|
| `id` | Event key | `evt-4001` | Yes | Primary key. |
| `actorKind` | `USER`, `SYSTEM`, or `SERVICE` | `SERVICE` | Yes | Agreed identity categories. |
| `actorId` | Executing actor fixed/system identity or user reference | `policy-recovery-worker` | Yes | No normal FK for fixed or system identities. |
| `initiatorKind` | User/system/service that triggered the workflow | `USER` | Optional | Distinguishes trigger from executor. |
| `initiatorId` | Initiator identity | `usr-12` | Optional | No assumption that it is a human actor. |
| `action` | Mutating or privileged action | `BLOCK_PARTICIPANT` | Yes | Vocabulary is logical and needs implementation review. |
| `occurredAt` | Event timestamp | Timestamp | Yes | Index may be needed. |
| `outcome` | Allowed, denied, completed, failed, unresolved | `COMPLETED` | Yes | Do not record secrets. |
| `sessionId` | Related classroom | `cls-101` | Optional | Normal FK if present. |
| `scopeId` | Related enforcement scope | `scope-campus-a` | Optional | Normal FK if present. |
| `operationId` | Correlation key to policy or class operation | `c-op-901` | Optional | Logical/correlation reference, not necessarily a foreign key. |

**Relationships:** May refer to a classroom or scope. Actor/initiator references use typed actor kind plus stable ID rather than pretending fixed identities are users.

**Polymorphic integrity:** `actorKind` and `initiatorKind` distinguish `USER`, `SYSTEM`, and `SERVICE`. `USER` actors may use a normal foreign key to `User` if the authentication design retains that relation. Fixed system/service IDs have no separate service table and cannot be enforced as one shared foreign-key target. Session and scope IDs remain normal foreign keys where present.

**Lifecycle/workflow:** Append after a relevant action or outcome. Historical events remain queryable according to the unresolved retention decision.

**Business rules:** Exclude credentials, join codes, room signing material, student personal data, and browsing history. A missing audit event does not prove an operation did or did not occur.

## 5. Entity Relationships

- **One-to-many:** `User` → `ClassroomSession`; `User` → proposed `UserRole`; `User` → proposed `AuthSession`; proposed `Role` → proposed `UserRole`; `ClassroomSession` → `Participant`; `PolicyProfile` → `PolicyVersion`; `EnforcementScope` → `PolicyLease`; `PolicyLease` → `PolicyOperation`; `ClassroomSession` → proposed class operations; proposed `ClassOperation` → proposed `ClassOperationStep`.
- **Many-to-many, proposed:** `User` ↔ `EnforcementScope` through the proposed scope-grant junction. This relationship is required for scoped administrator authorization if many administrators can manage many scopes.
- **Optional audit links:** `AuditEvent` may refer to a session or scope. `actorId` and `initiatorId` are typed logical references, not guaranteed foreign keys.
- **No media relationship:** The database references an SFU room/publication identifier but does not store live video or audio.

## 6. ERD

See [Database ERD](database-erd.md).

## 7. Important Workflows and Database Interactions

### Create a classroom

1. Read and authorize `User`.
2. Insert `ClassroomSession` with stable ID, owner, protected join code verifier, initial classroom state, and no automatic publication/policy state.
3. Optionally prepare an SFU room and store its reference.
4. The explicit class-start and policy application decisions remain separate.

### Open a classroom

1. Read the owning `User` and `ClassroomSession`.
2. Transition classroom state to open only after the agreed class-start decision and readiness checks succeed.
3. Begin admitting participants and allow publication separately.
4. Applying or verifying a policy remains a separate `PolicyLease`/`PolicyOperation` workflow.

### Student joining

1. Read `ClassroomSession` using the join-code path.
2. Validate code, state, capacity, and existing block.
3. Insert or update a `Participant` with pending/admitted/rejected state and minimal classroom identity.
4. Do not grant a viewer credential merely because the code is valid.

### Teacher admitting a student

1. Read `ClassroomSession` and owning teacher.
2. Read pending `Participant`.
3. Perform final state/code/block/capacity checks transactionally.
4. Update admission only for a still-pending participant.
5. Issue the media subscription through the SFU only after the admitted state is committed.

### Disconnecting and reconnecting

1. Update only participant `connectionState` on temporary disconnect.
2. Keep admission and block states unchanged.
3. On reconnect, read class state and participant admission/block state.
4. Reject reconnect for ended, removed, or blocked participants.
5. Issue fresh credentials only for valid admitted participants.

### Remove or block a participant

1. Create and authorize a proposed class operation.
2. Update participant admission to removed or blocked.
3. Revoke current media access and refresh capability.
4. Record media revocation outcome.
5. On backend failure, keep the operation unresolved and schedule recovery; do not claim SFU cleanup occurred unless verified.

### Start and stop broadcasting

1. Read `ClassroomSession` and publisher authority.
2. Increment or set `publicationVersion` for a new current publication intent.
3. Create a proposed class operation for the start/stop action where partial failure must be recoverable.
4. Mutate SFU publication and read back outcome.
5. Update `publicationState` and operation result. Admission remains unchanged.

### Pause and resume broadcasting

1. Read the owning teacher, open classroom, current publication, and publication version.
2. Create and bind a proposed class operation to the same publication version.
3. Apply pause/resume to the SFU or presentation control.
4. Update the publication state only after the result is observed.
5. Pausing/resuming does not change participant admission or the classroom lifecycle.

### End a classroom

1. Authorize the owning teacher.
2. Create a class operation and move class to `Ending`.
3. Reject joins and publishing; close/revoke media and verify application/media closure.
4. Record `mediaClosureOutcome` independently.
5. Trigger or continue any associated policy restoration.
6. Read the overall restoration outcome from related `PolicyLease` records; do not duplicate it on `ClassroomSession`. The class may be fully ended while restoration remains pending or unresolved.

### Apply a network policy

1. Authorize actor and scope.
2. Select an immutable `PolicyVersion`.
3. Persist `PolicyLease` baseline/owned-change/desired state before adapter mutation.
4. Create `PolicyOperation` with requested state.
5. Record adapter acceptance separately.
6. Observe effective configuration and verify affected client paths.
7. Update lease and operation status to verified/degraded/unresolved.

### Restore a network policy

1. Find lease and original configuration/owned-change evidence.
2. Detect external drift or conflicting IT changes.
3. Restore only ClassroomCast-owned changes.
4. Read back observed state and verify affected paths.
5. Mark lease/restoration verified or unresolved. Never assume read-back success equals all-clients verification.

### Expire a network policy lease

1. A durable worker detects `expiresAt` or an approved scheduled trigger.
2. It creates or resumes a `PolicyOperation` with `action = RESTORE` and proposed `triggerType = EXPIRY`.
3. It moves the related `PolicyLease` to `Restoring`, not `Restored`.
4. It reconciles external drift and restores only owned changes.
5. It records observed and verified evidence. Restoration failure or service unreachable leaves the lease `Unresolved`.
6. The class may remain open even when expiry restoration occurs, unless an approved rule says otherwise.

### Handle external policy configuration drift

1. Compare the current network configuration with original baseline and owned-change references.
2. Mark lease evidence degraded or unresolved if external changes conflict with safe restoration.
3. Do not overwrite unrelated school IT configuration.
4. Require explicit reconciliation or a proposed safe-recovery decision before release.

### Recover unfinished operations after backend restart

1. Read incomplete `PolicyOperation` and proposed `ClassOperation` records.
2. Check class/publication/scope/participant/lease state before replay.
3. Resume only unfinished proposed `ClassOperationStep` checkpoints and unfinished policy operations.
4. Return completed results for repeated operation identities.
5. Keep unresolved operations visible and retry safely.
6. Audit the recovery actor and outcome.

### Assign or revoke an application role

1. Authenticate the acting user and check an active `SYS` role.
2. For assignment, reject the request if the target already holds an `ACTIVE` record for that role; otherwise insert an `ACTIVE` `UserRole` with `grantedAt` and `grantedById`.
3. For revocation, reject the request if it would remove the last recoverable `SYS` assignment; otherwise set `REVOKED`, `revokedAt`, and `revokedById`.
4. Record an audit event with actor, target user, role, and outcome.
5. Subsequent privileged requests read the target's current active roles.

### Sign in, authenticate a request, and sign out

1. Look up the `User` by lowercase `username` and verify the password against `passwordHash`. Return the same failure for an unknown username and a wrong password.
2. Generate a random session token, store its hash in a new `AuthSession` with `expiresAt`, and return the token only in an httpOnly cookie.
3. On each request, hash the cookie token and load the matching `AuthSession`. Reject the request if none matches, `revokedAt` is set, or `expiresAt` has passed.
4. Load the user's active `UserRole` records for authorization; do not trust a role supplied by the client.
5. On sign-out, set `revokedAt` and clear the cookie. On account deactivation, set `revokedAt` on all of the user's open sessions.

### Administrator scope authorization

1. Authenticate the administrator.
2. Check the active `NET` (or approved `SYS`) role in `UserRole` and the active grant for the target scope.
3. Recheck grant at mutation time.
4. Revoking the grant prevents subsequent scope operations.
5. Fixed or service recovery workers use the approved service identity, not a synthetic human `User`.

### Audit event creation

1. Record actor kind and stable actor ID.
2. Record initiator kind/ID when a workflow was triggered by a user.
3. Record action, outcome, timestamp, and optional session/scope reference.
4. Exclude credentials, secrets, join codes, and unnecessary browsing or student data.

## 8. State Transitions and Integrity Rules

### Classroom lifecycle

`Created → Open → Ending → Ended`

Admission or publication can exist within an open class. `Ending` remains until application/media closure is verified.

### Publication lifecycle

`Not publishing → Publishing → Broadcasting → Paused/Stopping/Stopped/Unresolved`

The publication version changes for a newly current publication. Pause/stop does not close the classroom.

**Screen/audio decision:** The current model keeps one current classroom publication and does not imply separate screen and audio publication records. Whether screen and audio are coupled or independently controlled remains unresolved. If independent control is later approved, the model may need separate track/purpose fields or another proposed entity; no such entity is included now.

### Participant admission

`Pending → Admitted` or `Rejected`

Admitted participants may become `Removed` or `Blocked`.

### Participant connectivity

`Connected ↔ Disconnected`, independent of admission.

### Policy lease lifecycle

`Applying → Verified/Degraded/Restoring → Restored/Unresolved`

`Applying`, `Verified`, `Degraded`, `Restoring`, and `Unresolved` keep the scope occupied. `Restored` releases the scope after restoration is verified. `Unresolved` remains active until an approved reconciliation determines that owned changes no longer exist or are safely recoverable.

### Policy operation lifecycle

`Requested → Adapter accepted → Observed → Verified/Failed/Unresolved`

An adapter response may complete only one stage.

### Class operation lifecycle

`Requested → In progress → Verified/Completed/Failed/Unresolved`

This lifecycle is proposed and should exist only if restart-safe class/media/participant operations are required.

## 9. Security and Privacy Considerations

- Passwords are stored only as a slow, salted hash in the proposed `User.passwordHash` (Argon2id is recommended); the database never stores plaintext credentials, and the hash is never returned by an API or written to logs or audit events.
- Join codes are stored as protected verification values and expire with the classroom/active-code lifecycle.
- Student identity remains classroom-specific and minimal.
- Scope grants are separate from general administrator roles.
- Role assignments are checked at the backend on every privileged request and keep grant/revocation history instead of being deleted.
- Auth sessions store only a hash of the session token. The raw token is sent only in an httpOnly cookie and is never logged.
- Fixed system/service identities are used for background operations and clearly distinguished from users.
- The database stores secret references, not secret values, unless an approved secure reference mechanism requires otherwise.
- Policy snapshot/owned-change records must protect prior network configuration and be subject to operational access controls.
- Audit events exclude browsing history and unnecessary participant personal data.
- Media rooms, publication tracks, and live audio/video remain outside relational persistence.

## 10. Unresolved Decisions

### Finding 6 — remains unresolved

The following are pending owner/network/administrator discussion:

- Data retention periods.
- Deletion or anonymization rules.
- Audit history retention and access.
- Participant data retention.
- Proposed class-operation journal retention.
- Policy snapshot and owned-change retention.
- Optional feature scope for schedules, materials, group policies, participation history, and session history.

No period or deletion policy is assumed.

### Other unresolved decisions

- Exact admission mode/default and pending-request timeout.
- Student session identity/reference strength.
- Classroom class-start versus class-create semantics.
- Pause semantics and supported capture/browser combinations.
- Recovery retry ceilings and missed-schedule behavior.
- Exact scope-grant table name and fields.
- Whether the proposed `AuthSession`, `User.username`, and `User.passwordHash` are approved; the session lifetime and idle timeout values; password rules, password reset, sign-in rate limiting, and account deactivation (D01, D14).
- Whether the proposed `Role` and `UserRole` are approved, their final names and fields, and how the first SYS account is created and recovered (D01, D14).
- Whether the proposed class-operation journal is required in the final implementation.
- Policy snapshot and drift representation by the selected adapter.
- Database engine and enforcement of one-active-lease exclusivity.

## 11. Requirements Traceability

| Entity/relationship | Requirements/workflows |
|---|---|
| `ClassroomSession` ownership/state | T01, T08, F04, UC01 |
| `Participant` admission/block/reconnect | S01–S02, S06, T05–T06, F05/F08/F12, UC02/UC04/UC07 |
| `ClassroomSession` publication fields | T02–T04, S03–S05, F06/F07, UC03 |
| `PolicyProfile` / `PolicyVersion` | NAC02–NAC04, NAC07–NAC08, F09, UC05 |
| `EnforcementScope` / scope grant | NAC16–NAC18, CN10/OR12, F10, UC06 |
| Proposed `AuthSession` | AC-AUTH, D01, [API design](../architecture/05-api-design.md) identity rule |
| Proposed `Role` / `UserRole` | BF-06-07, AC-AUTH, D01, D14, [roles and permissions](../requirements/roles-and-permissions.md) |
| `PolicyLease` / `PolicyOperation` | NAC01, NAC05–NAC13, F10/F13/F14, UC06/UC08/UC09 |
| `AuditEvent` actor/initiator | NAC11, BR14, F10/F13/F14/F15 |
| Proposed class operations | T02/T06, F07/F08/F13, BR06–BR08/BR11 |
| Independent media/policy closure | F13, BR11 |
| Scoped only, no global block | T06, D03, F08 |

## 12. Change Summary

### Existing and unchanged

- `User`
- `ClassroomSession`
- `Participant`
- `PolicyProfile`
- `PolicyVersion`
- `EnforcementScope`
- `PolicyLease`
- `PolicyOperation`
- `AuditEvent`
- Existing entity relationships.

### Existing but extended

- `ClassroomSession`: publication state/version and media closure outcome; policy restoration outcome is not stored on the class.
- `Participant`: separate admission, connection, and block state; blocking is represented through `BLOCKED` admission state.
- `PolicyLease`: original configuration, owned changes, selected version, overall lifecycle, expiry, and recovery; detailed operation evidence remains in `PolicyOperation`.
- `PolicyOperation`: separate requested, accepted, observed, verified, and result state.
- `AuditEvent`: typed actor/initiator, session/scope references, and operation correlation.

### Proposed new entities

- Scope-grant junction for scoped administrator authorization.
- `Role` for the fixed list of application roles.
- `UserRole` for application role assignments and their history.
- `AuthSession` for revocable staff login sessions.
- Class-operation journal for restart-safe class/media/participant operations.
- Class-operation step journal for individual recovery checkpoints.

These are conditional proposals. The original entities are retained, and no global blocklist or optional-feature entity is proposed.

### Proposed new attributes

- Classroom publication state/version and media closure outcome.
- Participant connection state, classroom-block admission state, identity reference, last-seen, and decision reference.
- Policy baseline/owned-changes and per-operation accepted/observed/verified state.
- Typed audit actor/initiator and operation/session/scope references.
- `User` username and password hash for local sign-in.

### Unresolved

- Finding 6 retention and deletion.
- Scope-grant final name/fields.
- `Role` and `UserRole` final approval, names, and fields; first-SYS bootstrap and recovery.
- `AuthSession` final approval; session lifetime and idle timeout.
- `User.username` and `User.passwordHash` approval; password rules, reset, rate limiting, and deactivation.
- Class-operation journal final inclusion.
- Class-operation step final inclusion and state model.
- Policy snapshot/drift format.
- Admission timeout/block duration.
- Database-engine-specific constraints.
