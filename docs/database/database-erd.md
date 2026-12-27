# ClassroomCast database ERD

**Status:** Maintained logical design. The ERD contains the 16 confirmed MVP entities (D28) plus `EXPECTED_ROSTER_ENTRY` and `ATTENDANCE_RECORD` (D32). All are implemented as PostgreSQL tables by the Prisma migrations. Physical names are snake_case (for example `CLASSROOM_SESSION.teacherId` is `classroom_sessions.teacher_id`).

This document uses a domain overview and separate logical ERD diagrams to distinguish identity/admission, broadcast/media, network policy, and audit/operations. The [detailed database design](detailed-database-design.md) is canonical for entity definitions and decision status. The diagrams are Mermaid source; the repository does not maintain a separate rendered ERD image/export.

## Diagram status labels

- `USER`–`ROLE` many-to-many through `USER_ROLE` is a confirmed logical relationship. `USER_ROLE.assignedBy` separately identifies the user who assigned the role.
- `USER_ROLE` preserves each assignment interval. Its UUID primary key allows a later assignment after revocation; one active pair is recommended, with physical uniqueness enforcement to be finalized.
- Account, role, classroom, participant, profile, and scope lifecycle changes retain records; ordinary parent deletion must not cascade into history.
- `CLASS_OPERATION` is included in the confirmed MVP logical model.
- `BROADCAST_SESSION` is retained as the accepted separate record for each broadcasting period within a classroom.
- `USER_SCOPE_GRANT` is included in the MVP inventory for exact-scope authorization; only one grant per user/scope pair is active, with revoked history retained. Persistent media-grant records do not appear in the MVP ERD.
- `AUTH_SESSION_TOKEN` is included as confirmed hash-only refresh-token-generation history; it supports confirmed rotation, expiry, reuse detection, and safe concurrent refresh behavior.
- `ADMISSION_REQUEST`, `PARTICIPANT_SESSION`, `MEDIA_GRANT`, and `MEDIA_REVOCATION` are not needed in the current MVP direction; their responsibilities are handled by `Participant`, short-lived SFU credentials, and `ClassOperation`.
- `DIAGNOSTIC_EVENT` is recommended to be deferred absent concrete database-persistence requirements. `SYSTEM_SETTING` was added by D33 as a single row; only `updatedBy` links it to `USER`. `CLASS_OPERATION_STEP` is deferred. `EXPECTED_ROSTER_ENTRY` and `ATTENDANCE_RECORD` were added by D32. Learning-management entities are outside the MVP.
- No live media, credentials, or browsing-history data is modeled.

## 1. Conceptual ERD

The grouped overview separates domains visually. Labels show conceptual cardinalities; exact optionality and unresolved relationships are clarified below.

```mermaid
flowchart LR
    subgraph ID["Identity and admission"]
        USER
        ROLE
        USER_ROLE
        AUTH_SESSION
        AUTH_SESSION_TOKEN
    end
    subgraph CM["Classroom and media"]
        CLASSROOM_SESSION
        PARTICIPANT
        BROADCAST_SESSION
    end
    subgraph NP["Network policy"]
        ENFORCEMENT_SCOPE
        USER_SCOPE_GRANT
        POLICY_PROFILE
        POLICY_VERSION
        POLICY_LEASE
        POLICY_OPERATION
    end
    subgraph OP["Audit and durable operations"]
        CLASS_OPERATION
        AUDIT_EVENT
    end

    USER -- "1:N recipient (userId)" --> USER_ROLE
    USER -- "1:N required assigner (assignedBy)" --> USER_ROLE
    USER -- "0:N revoker; required when revoked" --> USER_ROLE
    ROLE -- "1:N" --> USER_ROLE
    USER -- "1:N" --> AUTH_SESSION
    AUTH_SESSION -- "1:N token generations" --> AUTH_SESSION_TOKEN
    USER -- "1:N owns" --> CLASSROOM_SESSION
    ENFORCEMENT_SCOPE -- "1:N, one active" --> CLASSROOM_SESSION
    POLICY_PROFILE -- "0..1:N chosen" --> CLASSROOM_SESSION
    USER -- "0:N human actor when actorKind=USER" --> AUDIT_EVENT
    CLASSROOM_SESSION -- "1:N" --> PARTICIPANT
    CLASSROOM_SESSION -- "1:N over time" --> BROADCAST_SESSION
    USER -- "1:N" --> USER_SCOPE_GRANT
    USER -- "1:N assigning user (grantedBy; recommended)" --> USER_SCOPE_GRANT
    USER -- "0:N revoking user (revokedBy; recommended)" --> USER_SCOPE_GRANT
    ENFORCEMENT_SCOPE -- "1:N" --> USER_SCOPE_GRANT
    POLICY_PROFILE -- "1:N" --> POLICY_VERSION
    ENFORCEMENT_SCOPE -- "1:N over time" --> POLICY_LEASE
    CLASSROOM_SESSION -- "1:N" --> POLICY_LEASE
    POLICY_VERSION -- "1:N over time" --> POLICY_LEASE
    POLICY_LEASE -- "1:N" --> POLICY_OPERATION
    CLASSROOM_SESSION -- "1:N" --> CLASS_OPERATION
    CLASSROOM_SESSION -- "0:N" --> AUDIT_EVENT
    ENFORCEMENT_SCOPE -- "0:N" --> AUDIT_EVENT
```

### Conceptual relationship explanations

- `USER`–`ROLE` is many-to-many through `USER_ROLE`; every assignment references exactly one user and role.
- A user owns classrooms; participants and broadcasts belong to one classroom.
- `BROADCAST_SESSION` records each broadcasting period within its classroom. Participant media authorization is not represented by a persistent MVP entity.
- `USER_ROLE.userId` identifies the user receiving the role; required `USER_ROLE.assignedBy` identifies the user who assigned it. On revocation, `revokedBy` and `revokedAt` are recorded together. A UUID primary key preserves revoked assignments while allowing later reassignment.
- `AUTH_SESSION` represents one login/device session. `AUTH_SESSION_TOKEN` rows retain refresh-token hashes and consumed state for reuse detection; access JWTs are not persisted.
- Policy versions are immutable and selected by leases. Whether a profile may exist without a version remains unresolved.
- A lease belongs to one classroom, one enforcement scope, and one exact policy version. A scope may have leases over time but only one active lease.
- `USER_SCOPE_GRANT` separates role membership from permission to manage an exact network scope.
- `CLASS_OPERATION` tracks progress/result, while `AUDIT_EVENT` records historical actions. `POLICY_OPERATION` is specifically for network policy.
- `CLASS_OPERATION` may be classroom-wide with neither target, or target exactly one participant or broadcast in that classroom. Both targets must not be populated simultaneously.
- `AUDIT_EVENT.actorUserId` is a conditional user FK when `actorKind = USER`; system/service actor references and typed initiator references are not unconditional user FKs. Optional classroom/scope references are normal relationships.

## 2. Logical ERD

```mermaid
erDiagram
    USER {
        uuid id PK
        string username UK "Optional; at least username or email"
        string fullName
        string email UK "Optional; at least username or email"
        string passwordHash "Required for local password auth"
        string accountStatus "ACTIVE or DISABLED"
        datetime createdAt
        datetime updatedAt
    }

    ROLE {
        uuid id PK
        string code UK
        string name
        string description
        string status "ACTIVE or INACTIVE"
        datetime createdAt
        datetime updatedAt
    }

    USER_ROLE {
        uuid id PK
        uuid userId FK "Role recipient"
        uuid roleId FK
        uuid assignedBy FK "Assigning user"
        datetime assignedAt
        uuid revokedBy FK "Nullable until revoked"
        datetime revokedAt
    }

    AUTH_SESSION {
        uuid id PK
        uuid userId FK
        datetime createdAt
        datetime expiresAt
        datetime revokedAt
        datetime lastUsedAt
        string revocationReason
    }

    AUTH_SESSION_TOKEN {
        uuid id PK
        uuid authSessionId FK
        string tokenHash UK
        datetime issuedAt
        datetime expiresAt
        datetime usedAt
        datetime revokedAt
    }

    CLASSROOM_SESSION {
        uuid id PK
        uuid teacherId FK
        string title
        string description "optional"
        int capacity "1-150"
        uuid scopeId FK
        uuid policyProfileId FK "optional"
        string joinCodeHash
        datetime joinCodeExpiresAt
        string classroomState
        string admissionMode "AUTO or MANUAL"
        datetime openedAt
        datetime endedAt
        datetime attendanceFinalisedAt "optional"
        uuid attendanceFinalisedBy FK "optional"
        datetime createdAt
        datetime updatedAt
    }

    EXPECTED_ROSTER_ENTRY {
        uuid id PK
        uuid classroomSessionId FK
        string name
        string studentReference "optional; unique among active entries"
        string source "MANUAL or CSV"
        uuid createdBy FK
        datetime removedAt "optional"
        uuid removedBy FK "optional"
        datetime createdAt
        datetime updatedAt
    }

    SYSTEM_SETTING {
        int id PK "always 1"
        int defaultCapacity "1-150"
        string defaultAdmissionMode "AUTO or MANUAL"
        boolean askStudentReference
        uuid updatedBy FK "optional"
        datetime createdAt
        datetime updatedAt
    }

    ATTENDANCE_RECORD {
        uuid id PK
        uuid classroomSessionId FK
        uuid rosterEntryId FK
        uuid participantId FK "optional"
        datetime firstRequestedAt "optional"
        string automaticStatus "PRESENT, LATE, PENDING or ABSENT"
        string correctedStatus "optional"
        string correctionReason "optional"
        uuid correctedBy FK "optional"
        datetime correctedAt "optional"
        datetime createdAt
        datetime updatedAt
    }

    PARTICIPANT {
        uuid id PK
        uuid classroomSessionId FK
        string identityReference
        string displayName
        string studentReference "optional; unverified"
        string admissionState
        string connectionState
        datetime requestedAt
        datetime admittedAt
        datetime rejectedAt
        datetime blockedAt
        datetime removedAt
        datetime lastSeenAt
        datetime createdAt
        datetime updatedAt
    }

    BROADCAST_SESSION {
        uuid id PK
        uuid classroomSessionId FK
        string sfuRoomReference
        string publicationReference
        string broadcastState
        integer publicationVersion
        datetime startedAt
        datetime endedAt
        datetime createdAt
    }

    POLICY_PROFILE {
        uuid id PK
        string name
        string description
        string status
        datetime createdAt
        datetime updatedAt
    }

    POLICY_VERSION {
        uuid id PK
        uuid profileId FK
        integer versionNumber
        string content "Immutable policy document; physical representation open"
        datetime createdAt
    }

    ENFORCEMENT_SCOPE {
        uuid id PK
        string name
        string adapterType
        string networkSelector
        string secretReference
        string status "ACTIVE or INACTIVE"
        datetime createdAt
        datetime updatedAt
    }

    USER_SCOPE_GRANT {
        uuid id PK
        uuid userId FK
        uuid scopeId FK
        uuid grantedBy FK
        datetime grantedAt
        uuid revokedBy FK
        datetime revokedAt
    }

    POLICY_LEASE {
        uuid id PK
        uuid scopeId FK
        uuid classroomSessionId FK
        uuid policyVersionId FK
        jsonb originalConfiguration
        jsonb ownedChanges
        string leaseState
        datetime expiresAt
        datetime createdAt
        datetime updatedAt
    }

    POLICY_OPERATION {
        uuid id PK
        uuid policyLeaseId FK
        string operationId
        string action
        string requestedState
        string acceptedState
        string observedState
        string verifiedState
        string resultState
        integer retryCount
        datetime requestedAt
        datetime completedAt
        datetime verifiedAt
        string externalOperationReference
    }

    CLASS_OPERATION {
        uuid id PK
        string operationId "Unique within classroom (recommended)"
        uuid classroomSessionId FK
        uuid participantId FK
        uuid broadcastSessionId FK
        string action
        integer requestedVersion
        string progressState
        string resultState
        datetime startedAt
        datetime completedAt
        datetime updatedAt
        datetime verifiedAt
        string externalOperationReference
    }

    AUDIT_EVENT {
        uuid id PK
        string actorKind
        uuid actorUserId FK
        string actorReference
        string initiatorKind
        string initiatorId
        string action
        datetime occurredAt
        string outcome
        uuid classroomSessionId FK
        uuid scopeId FK
        string operationId
    }

    USER ||--o{ USER_ROLE : receives
    ROLE ||--o{ USER_ROLE : assigned_to
    USER ||--o{ USER_ROLE : assigns
    USER o|--o{ USER_ROLE : revokes
    USER ||--o{ AUTH_SESSION : has
    AUTH_SESSION ||--o{ AUTH_SESSION_TOKEN : rotates
    USER ||--o{ CLASSROOM_SESSION : owns
    ENFORCEMENT_SCOPE ||--o{ CLASSROOM_SESSION : hosts
    POLICY_PROFILE |o--o{ CLASSROOM_SESSION : chosen_by
    USER o|--o{ AUDIT_EVENT : may_generate
    CLASSROOM_SESSION ||--o{ PARTICIPANT : contains
    CLASSROOM_SESSION ||--o{ EXPECTED_ROSTER_ENTRY : expects
    EXPECTED_ROSTER_ENTRY ||--o| ATTENDANCE_RECORD : has
    PARTICIPANT o|--o{ ATTENDANCE_RECORD : may_match
    CLASSROOM_SESSION ||--o{ BROADCAST_SESSION : broadcasts_over_time
    POLICY_PROFILE ||--o{ POLICY_VERSION : has
    USER ||--o{ USER_SCOPE_GRANT : receives
    USER ||--o{ USER_SCOPE_GRANT : grants
    USER |o--o| SYSTEM_SETTING : updates
    USER o|--o{ USER_SCOPE_GRANT : revokes
    ENFORCEMENT_SCOPE ||--o{ USER_SCOPE_GRANT : authorizes
    ENFORCEMENT_SCOPE ||--o{ POLICY_LEASE : scopes
    CLASSROOM_SESSION ||--o{ POLICY_LEASE : belongs_to
    POLICY_VERSION ||--o{ POLICY_LEASE : is_selected_by
    POLICY_LEASE ||--o{ POLICY_OPERATION : has
    CLASSROOM_SESSION ||--o{ CLASS_OPERATION : tracks
    PARTICIPANT o|--o{ CLASS_OPERATION : may_target
    BROADCAST_SESSION o|--o{ CLASS_OPERATION : may_target
    CLASSROOM_SESSION o|--o{ AUDIT_EVENT : may_record
    ENFORCEMENT_SCOPE o|--o{ AUDIT_EVENT : may_record
```

## Logical cardinalities

- One `USER` may have zero or more `USER_ROLE` assignments and `AUTH_SESSION` records. One `ROLE` may be assigned to zero or more users; each `USER_ROLE` identifies exactly one user/role pair.
- Each `USER_ROLE` row has one recipient, one role, and one assigning user; a revoked row also has a revoking user and timestamp. Only an unrevoked row for an active account and active role grants authorization. Reassignment creates a new row.
- One `USER` may own zero or more `CLASSROOM_SESSION` records; each classroom has exactly one owner.
- One `CLASSROOM_SESSION` may contain zero or more `PARTICIPANT` records and zero or more `BROADCAST_SESSION` records over time. At most one broadcast may be active for one classroom.
- `BROADCAST_SESSION` records one broadcasting period and belongs to exactly one classroom. A classroom may have zero or many broadcasts over time, with at most one active broadcast.
- Media authorization is separate from admission but is not persisted as an MVP `MEDIA_GRANT`: the backend issues short-lived SFU credentials only after checking participant admission, classroom state, and broadcast state.
- Access JWTs are not stored. Refresh-token rotation, expiry, reuse detection, hash-only history, and safe handling of simultaneous legitimate refreshes are confirmed. Exact lifetimes, cookie strategy, retention, and concurrency implementation remain unresolved.
- A `POLICY_PROFILE` may have zero or more `POLICY_VERSION` records. Every version belongs to exactly one profile. Whether a profile may exist before its first version is a workflow/creation decision, not a relationship cardinality change.
- `USER` and `ENFORCEMENT_SCOPE` have a confirmed many-to-many relationship through `USER_SCOPE_GRANT`; only one active grant per pair is allowed, and a `NET` role without an active grant does not authorize a scope.
- An `ENFORCEMENT_SCOPE` may have many leases over time but only one active lease.
- A `CLASSROOM_SESSION` may have leases for multiple scopes. Each lease selects exactly one `POLICY_VERSION` and has zero or more `POLICY_OPERATION` records.
- Every `CLASS_OPERATION` belongs to exactly one classroom and is either classroom-wide (neither target) or targets exactly one participant or broadcast (never both). Any target must belong to the same classroom.
- `USER` may generate zero or many audit events as a human actor; the audit actor is optional and `actorKind = USER` is required for a human-user reference. `AUDIT_EVENT` may also reference zero or one classroom and zero or one scope. Typed actor/initiator references and operation correlation IDs are not necessarily unconditional foreign keys.
- The MVP ERD contains no `MEDIA_GRANT`, `MEDIA_REVOCATION`, `ADMISSION_REQUEST`, `PARTICIPANT_SESSION`, `SYSTEM_SETTING`, `DIAGNOSTIC_EVENT`, `CLASS_OPERATION_STEP`, or learning-management entities.
- The ERD shows logical relations, not physical `ON DELETE` syntax. The detailed design recommends restricting parent deletion for retained records and using lifecycle changes; no historical relationship should use ordinary cascade deletion.
- Retention is configurable by category, with no durations selected. Legal holds and unresolved policy operations/leases block ordinary archival/deletion. No retention-management entity is introduced.

## Authorization and cross-entity integrity

- `USER_ROLE` records assignments; role membership does not imply class ownership or network-scope authority.
- `CLASSROOM_SESSION.teacherId` is the resource-owner relationship. The authenticated server identity—not client input—must be used to set and check it.
- `USER_SCOPE_GRANT` is checked for the exact `ENFORCEMENT_SCOPE`; no global NET grant is implied.
- Admission and media authorization are distinct. After checking that the participant is admitted and the classroom and broadcast are active, the backend issues short-lived, narrowly scoped SFU credentials. Student credentials are subscribe-only; teacher publishing requires TCH authorization and classroom ownership. These checks are enforced by the backend/SFU credential issuer, not by a persistent media-grant row.
- Removing/blocking a participant or ending a class prevents future media credential issuance or renewal and requires immediate SFU access revocation with verification. Failures remain unresolved and recoverable; provider-specific evidence and retry behavior remain integration details.
- `CLASS_OPERATION` must have either neither target populated (classroom-wide) or exactly one of `participantId` and `broadcastSessionId` populated. Both targets must not be populated together. This logical invariant requires a database-level constraint where supported or transactional backend validation. Any target must belong to the operation's classroom.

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

`POLICY_LEASE` stores the overall temporary-policy relationship and lifecycle: selected version, JSONB original configuration, JSONB ClassroomCast-owned changes, expiry, and overall lease state.

`POLICY_OPERATION` stores individual actions and evidence: requested state, adapter acceptance, read-back observation, verification, retries, and result. It must not duplicate the lease's overall state as an independent source of truth.

## Policy snapshot and restoration

`originalConfiguration` and `ownedChanges` use PostgreSQL JSONB as the accepted snapshot-storage direction. These snapshots do not by themselves prove safe ownership or restoration. Detect external drift and reconcile conflicts; never blindly overwrite unrelated administrator changes.

There is no `CLASSROOM_SESSION.policyRestorationOutcome`; restoration status belongs to one or more related leases and is calculated for an overall view when necessary.

## User-to-scope grants

`USER_SCOPE_GRANT` has UUID relationships to `USER` and `ENFORCEMENT_SCOPE`. Only one grant for a `(userId, scopeId)` pair is active; revocation changes grant state rather than erasing history, and a later grant creates a new row. The physical uniqueness mechanism and assignment authority remain implementation-level details.

The relationship is included in the confirmed MVP inventory.

## Audit polymorphism

`AUDIT_EVENT.actorKind` and `initiatorKind` distinguish `USER`, `SYSTEM`, and `SERVICE`. `actorUserId` is the optional user FK for human actors; `actorReference` and `initiatorId` are typed identifiers:

- For `USER`, an application user foreign-key relationship may be used if the retained design selects one.
- For `SYSTEM` or `SERVICE`, fixed non-user identifiers are used.

This polymorphic representation prevents system/service identities from becoming fake users, but it cannot provide unconditional referential integrity for every actor ID. Session and scope references can remain normal foreign keys when present.

## Authentication uncertainty

Username-or-email login with unique identifiers, UUID keys, disabled-account lifecycle, one `AUTH_SESSION` per login/device, and hash-only `AUTH_SESSION_TOKEN` generation history are confirmed logical directions. Exact staff fields and normalization, credential mechanism, token lifetimes, cookie strategy, concurrency implementation, and role catalog remain unresolved. Authentication and authorization are not implemented.

## Participant identity uncertainty

`PARTICIPANT.identityReference` is proposed and classroom-specific. It may support reconnect and browser refresh, but it does not establish a permanent student identity or global block. If browser storage is cleared, matching the participant/block becomes uncertain and must remain unresolved until an approved mechanism is selected.
