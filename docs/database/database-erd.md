# ClassroomCast database ERD

**Status:** Proposed conceptual and logical design; not implemented.

This document contains one conceptual ERD and one logical ERD. The [detailed database design](detailed-database-design.md) is the canonical description.

## Diagram status labels

- Existing entities use the established ClassroomCast names.
- `ROLE` and `USER_ROLE` are proposed role entities, present in the development schema.
- `AUTH_SESSION` is a proposed staff login session entity, present in the development schema.
- `USER_SCOPE_GRANT` is a proposed junction entity.
- `CLASS_OPERATION` is a proposed operation journal.
- `CLASS_OPERATION_STEP` is a proposed checkpoint entity.
- No live media or browsing-history data is shown.

## 1. Conceptual ERD

The cardinality for `POLICY_PROFILE` → `POLICY_VERSION` is deliberately unresolved. The workflow has not established whether an empty profile may exist.

```mermaid
erDiagram
    USER ||--o{ CLASSROOM_SESSION : owns
    CLASSROOM_SESSION ||--o{ PARTICIPANT : contains
    POLICY_PROFILE ||--o{ POLICY_VERSION : has
    USER ||--o{ USER_ROLE : holds
    ROLE ||--o{ USER_ROLE : is_assigned_through
    USER ||--o{ AUTH_SESSION : signs_in_with
    USER ||--o{ USER_SCOPE_GRANT : receives
    ENFORCEMENT_SCOPE ||--o{ USER_SCOPE_GRANT : authorizes
    ENFORCEMENT_SCOPE ||--o{ POLICY_LEASE : scopes
    CLASSROOM_SESSION ||--o{ POLICY_LEASE : may_use
    POLICY_VERSION ||--o{ POLICY_LEASE : is_selected_by
    POLICY_LEASE ||--o{ POLICY_OPERATION : has
    CLASSROOM_SESSION ||--o{ CLASS_OPERATION : tracks
    PARTICIPANT o|--o{ CLASS_OPERATION : may_target
    CLASS_OPERATION ||--o{ CLASS_OPERATION_STEP : has
    CLASSROOM_SESSION o|--o{ AUDIT_EVENT : may_have
    ENFORCEMENT_SCOPE o|--o{ AUDIT_EVENT : may_have
```

### Conceptual relationship explanations

- `USER` owns `CLASSROOM_SESSION`.
- `CLASSROOM_SESSION` contains `PARTICIPANT`. Every participant belongs to exactly one classroom, while a classroom may contain none or many participants. The participant block is represented in its admission state, not by a separate global block entity.
- `POLICY_PROFILE` and `POLICY_VERSION` are separate because applied versions must remain immutable.
- Profile and version creator/owner attribution is not established as a core relationship. If retained, it should use a typed actor reference rather than a mandatory user foreign key.
- `USER` holds zero or many proposed `USER_ROLE` records, each pointing to one `ROLE` (SYS, TCH, NET).
- `USER` may have zero or many proposed `AUTH_SESSION` records, one per signed-in device or browser. Students do not have auth sessions. A role grants no network scope by itself.
- `USER` and `ENFORCEMENT_SCOPE` require scoped many-to-many authorization. The proposed `USER_SCOPE_GRANT` junction is not yet approved as a final table.
- `ENFORCEMENT_SCOPE` has at most one active `POLICY_LEASE`; different scopes may have simultaneous active leases.
- `CLASSROOM_SESSION` may have no policy lease or many leases over different scopes. Every policy lease belongs to exactly one classroom.
- `POLICY_VERSION` can be selected by many leases over time. Every lease selects exactly one policy version.
- `POLICY_LEASE` owns the overall temporary-policy lifecycle and has individual `POLICY_OPERATION` attempts.
- `POLICY_LEASE.lastOperationId` is a foreign key to `POLICY_OPERATION.id`, not to `PolicyOperation.operationId`.
- `CLASS_OPERATION` is proposed only for restart-safe class/media/participant work.
- Every `CLASS_OPERATION` belongs to exactly one `CLASSROOM_SESSION`. `participantId` is optional, so operations that affect an entire classroom or publication do not target a participant.
- Each `CLASS_OPERATION_STEP` belongs to exactly one `CLASS_OPERATION` through `classOperationId`, which references `ClassOperation.id`.
- `AUDIT_EVENT` is historical and may refer to a classroom or scope. Actor/initiator use typed logical references rather than unconditional foreign keys.

## 2. Logical ERD

```mermaid
erDiagram
    USER {
        string id PK
        string username UK
        string passwordHash
    }

    CLASSROOM_SESSION {
        string id PK
        string teacherId FK
        string joinCodeHash
        string classroomState
        datetime openedAt
        datetime endedAt
        string mediaRoomId
        string publicationState
        integer publicationVersion
        string mediaClosureOutcome
    }

    PARTICIPANT {
        string id PK
        string sessionId FK
        string identityReference
        string admissionState
        string connectionState
        datetime blockedAt
        datetime lastSeenAt
        string decisionReference
    }

    POLICY_PROFILE {
        string id PK
        string name
        string lifecycleState
    }

    POLICY_VERSION {
        string id PK
        string profileId FK
        integer versionNumber
        string contentReference
        datetime createdAt
        string createdByReference
    }

    ENFORCEMENT_SCOPE {
        string id PK
        string adapterType
        string networkSelector
        string capabilityReference
        string secretReference
        string authorizationState
    }

    ROLE {
        string id PK
        string code UK
        string name
    }

    AUTH_SESSION {
        string id PK
        string userId FK
        string tokenHash UK
        datetime createdAt
        datetime expiresAt
        datetime lastSeenAt
        datetime revokedAt
    }

    USER_ROLE {
        string id PK
        string userId FK
        string roleId FK
        string grantState
        datetime grantedAt
        string grantedById FK
        datetime revokedAt
        string revokedById FK
    }

    USER_SCOPE_GRANT {
        string id PK
        string userId FK
        string scopeId FK
        string grantState
        datetime grantedAt
        datetime revokedAt
    }

    POLICY_LEASE {
        string id PK
        string scopeId FK
        string sessionId FK
        string desiredPolicyVersionId FK
        string originalConfigurationReference
        string ownedChangesReference
        string desiredState
        string leaseState
        string lastOperationId FK
        datetime expiresAt
    }

    POLICY_OPERATION {
        string id PK
        string leaseId FK
        string operationId
        string requesterReference
        string action
        string triggerType
        string requestedState
        string adapterAcceptedState
        string observedState
        string verifiedState
        string resultState
        integer retryCount
        datetime verificationAt
    }

    CLASS_OPERATION {
        string id PK
        string operationId
        string sessionId FK
        string participantId FK
        string publicationTarget
        string requesterReference
        string action
        string requestedVersion
        string progressState
        string resultState
        datetime startedAt
        datetime completedAt
        datetime updatedAt
    }

    CLASS_OPERATION_STEP {
        string id PK
        string classOperationId FK
        integer stepOrder
        string stepKey
        string stepState
        string resultState
        string externalReference
        datetime startedAt
        datetime completedAt
        datetime updatedAt
    }

    AUDIT_EVENT {
        string id PK
        string actorKind
        string actorId
        string initiatorKind
        string initiatorId
        string action
        datetime occurredAt
        string outcome
        string sessionId FK
        string scopeId FK
        string operationId
    }

    USER ||--o{ CLASSROOM_SESSION : owns
    POLICY_PROFILE ||--o{ POLICY_VERSION : has
    USER ||--o{ USER_ROLE : holds
    ROLE ||--o{ USER_ROLE : is_assigned_through
    USER o|--o{ USER_ROLE : grants_or_revokes
    USER ||--o{ AUTH_SESSION : signs_in_with
    USER ||--o{ USER_SCOPE_GRANT : receives
    ENFORCEMENT_SCOPE ||--o{ USER_SCOPE_GRANT : authorizes
    ENFORCEMENT_SCOPE ||--o{ POLICY_LEASE : scopes
    CLASSROOM_SESSION ||--o{ POLICY_LEASE : belongs_to
    POLICY_VERSION ||--o{ POLICY_LEASE : is_selected_by
    POLICY_LEASE ||--o{ POLICY_OPERATION : has
    CLASSROOM_SESSION ||--o{ PARTICIPANT : contains
    CLASSROOM_SESSION ||--o{ CLASS_OPERATION : tracks
    PARTICIPANT o|--o{ CLASS_OPERATION : may_target
    CLASS_OPERATION ||--o{ CLASS_OPERATION_STEP : has
    CLASSROOM_SESSION o|--o{ AUDIT_EVENT : may_record
    ENFORCEMENT_SCOPE o|--o{ AUDIT_EVENT : may_record
```

## Logical cardinalities

- One `USER` may own zero or more `CLASSROOM_SESSION` records.
- One `CLASSROOM_SESSION` may contain zero or more `PARTICIPANT` records.
- A `POLICY_PROFILE` may have zero or more versions until the empty-profile workflow is decided.
- A `POLICY_VERSION` belongs to one profile if versioned profile creation is used.
- One `USER` may hold zero or more proposed `USER_ROLE` records, with at most one `ACTIVE` record per role.
- One `ROLE` may be referenced by zero or more `USER_ROLE` records.
- One `USER` may have zero or more `AUTH_SESSION` records.
- `USER` and `ENFORCEMENT_SCOPE` have a proposed many-to-many relationship through `USER_SCOPE_GRANT`.
- An `ENFORCEMENT_SCOPE` may have many leases over time but only one active lease.
- A `CLASSROOM_SESSION` may use leases for multiple scopes.
- A `POLICY_LEASE` may have one or more operations for apply, verify, restore, and retry work.
- `CLASS_OPERATION` and additional scope-grant relationships are proposed, not existing approved entities.
- Every `CLASS_OPERATION` belongs to exactly one classroom; `PARTICIPANT` is an optional target, not a required foreign key.
- Every `CLASS_OPERATION_STEP` belongs to exactly one `CLASS_OPERATION` through `classOperationId`.

## Participant state consistency

`PARTICIPANT.admissionState` is the participant lifecycle:

- `PENDING`
- `ADMITTED`
- `REJECTED`
- `REMOVED`
- `BLOCKED`

`PARTICIPANT.connectionState` is independent:

- `CONNECTED`
- `DISCONNECTED`

Valid examples:

- `ADMITTED + CONNECTED`
- `ADMITTED + DISCONNECTED`
- `PENDING + CONNECTED`
- `PENDING + DISCONNECTED`
- `BLOCKED + CONNECTED` while media revocation may still be pending
- `BLOCKED + DISCONNECTED`
- `REJECTED + CONNECTED/DISCONNECTED` while media cleanup is pending or verified
- `REMOVED + CONNECTED/DISCONNECTED` while media cleanup is pending or verified

The model does not represent `ADMITTED + BLOCKED`; blocking changes admission to `BLOCKED`. A block remains effective for the lifetime of the classroom. `REJECTED`, `REMOVED`, and `BLOCKED` do not require `DISCONNECTED` immediately: `connectionState` describes observed application/SFU state and may remain connected until media revocation is verified.

## Policy lease active-state rules

The one-active-lease rule applies until owned temporary changes no longer exist or are safely restored.

- `Applying`: active; scope occupied.
- `Verified`: active; scope occupied.
- `Degraded`: active; scope occupied until recovery succeeds or a safe operator decision is recorded.
- `Restoring`: active; scope occupied.
- `Unresolved`: active; scope remains occupied unless an approved recovery decision establishes that no owned changes remain.
- `Restored`: scope released only after restoration is verified and the lease no longer owns unresolved changes.

## Policy responsibility boundaries

`POLICY_LEASE` stores the overall temporary-policy relationship and lifecycle: selected version, original configuration reference, owned changes, expiry, and overall lease state.

`POLICY_OPERATION` stores individual actions and evidence: requested state, adapter acceptance, read-back observation, verification, retries, and result. It must not duplicate the lease's overall state as an independent source of truth.

## Policy snapshot and restoration

`originalConfigurationReference` identifies baseline information, while `ownedChangesReference` identifies changes attributable to ClassroomCast. These references do not promise that a complete snapshot is always safe. External drift and conflicting school IT configuration require reconciliation.

There is no `CLASSROOM_SESSION.policyRestorationOutcome`; restoration status belongs to one or more related leases and is calculated for an overall view when necessary.

## User roles

`ROLE` holds the three fixed role rows. The proposed `USER_ROLE` has normal foreign keys to `ROLE` and to `USER` for the role holder, and optional foreign keys to `USER` for the granting and revoking actor. Revocation changes grant state rather than deleting the record. `STU` is not a stored role because students are classroom-specific participants. The final name and fields remain proposed.

## Auth sessions

The proposed `AUTH_SESSION` has a normal foreign key to `USER`. It stores only a hash of the session token; the raw token stays in the browser's httpOnly cookie. Logout and account deactivation set `revokedAt` instead of deleting the record. The sign-in credential method, session lifetime, and idle timeout remain unresolved (D01).

## User-to-scope grants

The proposed `USER_SCOPE_GRANT` has normal foreign keys to `USER` and `ENFORCEMENT_SCOPE`. Revocation changes grant state rather than erasing historical access evidence.

The final grant name and fields remain proposed.

## Audit polymorphism

`AUDIT_EVENT.actorKind` and `initiatorKind` distinguish `USER`, `SYSTEM`, and `SERVICE`. `actorId` and `initiatorId` are typed identifiers:

- For `USER`, an application user foreign-key relationship may be used if the retained design selects one.
- For `SYSTEM` or `SERVICE`, fixed non-user identifiers are used.

This polymorphic representation prevents system/service identities from becoming fake users, but it cannot provide unconditional referential integrity for every actor ID. Session and scope references can remain normal foreign keys when present.

## Authentication uncertainty

No `User` authentication or account-management attributes are finalized. Local sign-in through `USER.username` and `USER.passwordHash` is proposed because no external identity provider is available offline. Roles are proposed through `ROLE` and `USER_ROLE`, and login sessions through `AUTH_SESSION`. None of these are approved. Password rules, password reset, account deactivation, and scope grant administration remain unresolved.

## Participant identity uncertainty

`PARTICIPANT.identityReference` is proposed and classroom-specific. It may support reconnect and browser refresh, but it does not establish a permanent student identity or global block. If browser storage is cleared, matching the participant/block becomes uncertain and must remain unresolved until an approved mechanism is selected.
