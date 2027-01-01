# ClassroomCast detailed conceptual database design

**Document status:** Maintained logical design; entity statuses are distinguished below. No implementation claim.
**Scope:** Database and ERD documentation only.
**Physical database:** PostgreSQL and Prisma are the repository direction. UUID keys and JSONB lease snapshots are accepted choices; this document does not define a physical schema. The approved physical mapping is implemented by the Prisma schema and initial migration (D28); this logical design remains authoritative for entities and fields.

**Attribute status legend:** Existing attribute, Confirmed decision, Proposed attribute, or Implementation-level unresolved detail. Confirmed logical choices are not implemented physical columns.

## 1. Document Overview

### Purpose

This document refines the existing logical model while preserving its entities. It incorporates confirmed logical decisions, the supplied database proposal, and the authorization review without treating either proposal as implemented or fully approved.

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
- `ClassroomCast_Data_Design_and_Future_Comparison.pdf` is an external proposal, not repository documentation; the named PDF was not found in the repository during this review.

### Design assumptions and limitations

- This is a logical data model, not a migration or physical schema.
- PostgreSQL and Prisma are declared by repository scaffolding; UUID identifiers and JSONB lease snapshots are accepted directions, while schema, indexes, constraints, transactions, and migrations remain unimplemented.
- A confirmed requirement is not made more specific merely by a proposed attribute.
- Confirmed database relationships are distinguished from proposed workflow implementation.
- Recommendations remain recommendations until approved; unresolved values remain explicitly unresolved.
- Configurable retention by data category is confirmed. Durations, owners, holds, and execution details remain unresolved.

## 2. Database Design Principles

1. **Preserve existing responsibilities.** Classroom state, participant state, publication state, policy state, and audit history remain separate.
2. **Store operational truth, not remote activity.** Live media stays in the SFU. The database stores ownership, state, versions, results, and recovery intent.
3. **Use durable intent for important operations.** An API acknowledgement or browser action is not sufficient evidence that a backend/SFU/policy mutation completed.
4. **Represent current state separately from evidence.** Requested, accepted, observed, and verified policy states must not be conflated.
5. **Enforce resources and transitions at the backend.** UI visibility is not authorization.
6. **Keep student data minimal.** A classroom-specific participant reference is sufficient for current scope; no global student identity or global blocklist is assumed.
7. **Separate work from history.** Operation records support retries and resume; audit records document historical actions.
8. **Do not store secrets or live browsing evidence.** Store protected secret references and minimal outcome evidence only.
9. **Separate logical from physical design.** Names and relationships express information needs; PostgreSQL/Prisma choices, when approved for physical implementation, require their own schema and migration review.
10. **Keep authorization dimensions distinct.** Authentication, role, classroom ownership, exact scope grant, and current lifecycle state are separate backend checks.
11. **Preserve history through lifecycle changes.** Disable, revoke, end, or deactivate records instead of physically deleting them during ordinary operation.
12. **Retention is category-specific and controlled.** Do not invent durations or delete unresolved recovery evidence; legal holds take precedence.

## 3. MVP Entity Inventory — 16 entities

| Domain                      | Entities                                                                                                 |  Count |
| --------------------------- | -------------------------------------------------------------------------------------------------------- | -----: |
| Identity and authentication | `User`, `Role`, `UserRole`, `AuthSession`, `AuthSessionToken`                                            |      5 |
| Classroom and media         | `ClassroomSession`, `Participant`, `BroadcastSession`                                                    |      3 |
| Network policy              | `PolicyProfile`, `PolicyVersion`, `EnforcementScope`, `UserScopeGrant`, `PolicyLease`, `PolicyOperation` |      6 |
| Operations and audit        | `ClassOperation`, `AuditEvent`                                                                           |      2 |
| **Total**                   |                                                                                                          | **16** |

`ClassOperation` is grouped with operations because it tracks classroom/media/participant work; `PolicyOperation` is specifically for network policy.

| Entity             | Responsibility                                                                      | Status                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `User`             | Staff identity, account lifecycle, classroom owner, and human actor reference.      | Included; username/email login, unique identifiers, UUID key, and disable-not-delete lifecycle confirmed.                                        |
| `Role`             | Predefined application responsibility.                                              | Included as entity separate from `User`; UUID key and inactive-not-delete lifecycle confirmed.                                                   |
| `UserRole`         | User-to-role assignment and grant/revocation history.                               | Included; history confirmed. UUID primary key supports reassignment without erasing history; one active pair is the recommended uniqueness rule. |
| `AuthSession`      | One staff login session/device.                                                     | Included; UUID key; access JWTs not persisted.                                                                                                   |
| `AuthSessionToken` | Hash-only refresh-token generation history for an `AuthSession`.                    | Included; rotation, expiry, reuse detection, and atomic safe refresh are confirmed; exact concurrency implementation is deferred.                |
| `ClassroomSession` | Classroom owner, admission mode, and classroom lifecycle.                           | Included; UUID key; `AUTO`/`MANUAL` admission mode chosen at creation.                                                                           |
| `Participant`      | One student's membership and admission/connection state in one classroom.           | Included; UUID key; removal/block history is retained; not a permanent student account.                                                          |
| `BroadcastSession` | One individual broadcasting period and its SFU lifecycle references.                | Included; retained as a separate entity.                                                                                                         |
| `PolicyProfile`    | Reusable policy profile.                                                            | Included; deactivate rather than delete.                                                                                                         |
| `PolicyVersion`    | Immutable policy version selected by a lease.                                       | Included; updates create new versions, old versions remain referenced.                                                                           |
| `EnforcementScope` | Authorized network/adapter target.                                                  | Included; deactivate rather than delete and protect unresolved leases.                                                                           |
| `UserScopeGrant`   | Authorization for one user to administer one exact scope.                           | Included; one active `(userId, scopeId)` grant, with revoked history retained.                                                                   |
| `PolicyLease`      | Temporary policy ownership, baseline/owned changes, lifecycle, and restoration.     | Included; PostgreSQL JSONB is the accepted direction for baseline and owned-change snapshots.                                                    |
| `PolicyOperation`  | Individual policy apply, verify, restore, and retry evidence.                       | Included.                                                                                                                                        |
| `ClassOperation`   | Durable progress/result for important classroom, participant, and media operations. | Included; no separate `MediaRevocation` entity.                                                                                                  |
| `AuditEvent`       | Append-only historical actor/action/resource/outcome record.                        | Included.                                                                                                                                        |

### Non-MVP entity decisions

| Candidate                                                                                                                                                               | Disposition                                | Reason                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AdmissionRequest`                                                                                                                                                      | Not needed in current MVP                  | `Participant` carries admission state; separate repeated-request history is not required. Revisit only if attempts/cancellations need independent history.                                                                                                                                    |
| `ParticipantSession`                                                                                                                                                    | Not needed in current MVP                  | Student membership remains on `Participant`; no independent per-device student session/credential lifecycle is required.                                                                                                                                                                      |
| Persistent `MediaGrant`                                                                                                                                                 | Not needed in current MVP                  | The backend issues short-lived SFU credentials after checking current admission, classroom, broadcast, and authorization state.                                                                                                                                                               |
| `MediaRevocation`                                                                                                                                                       | Not needed in current MVP                  | `ClassOperation` tracks immediate revocation work, verification, and outcome; a separate entity would duplicate operation responsibility.                                                                                                                                                     |
| `ExpectedRosterEntry`, `AttendanceRecord`                                                                                                                               | Added by D32                               | Approved on 26 December 2026 from CR-01 items 1–5, outside the original 16 entities.                                                                                                                                                                                                          |
| `SystemSetting`                                                                                                                                                         | Added by D33                               | Approved on 27 December 2026 for T16.104: one row with the defaults for new classes. Other settings stay in environment/application configuration.                                                                                                                                            |
| `DiagnosticEvent`                                                                                                                                                       | Recommended defer                          | Structured application/infrastructure logs cover transient service diagnostics; `AuditEvent`, `ClassOperation`, and `PolicyOperation` cover durable security/business history and recoverable work. Include only if queryable application-database diagnostics become a concrete requirement. |
| `Exam`, `ExamQuestion`, `ExamAttempt`, `ExamAnswer`, `ExamResult`, `Quiz`, `Poll`, `Question`, `StudentGroup`, `Enrollment`, other learning-/school-management entities | Future proposals; not approved or included | No current MVP requirement justifies these entities. Preserve historical proposals; do not model them in the MVP ERD.                                                                                                                                                                         |
| `ClassOperationStep`                                                                                                                                                    | Deferred                                   | Overall operation progress/result is represented by `ClassOperation`; separate durable step records are not currently required.                                                                                                                                                               |

The recommendation to defer `DiagnosticEvent` does not establish that it is prohibited forever. It stays outside the 16-entity MVP inventory unless a concrete requirement and owner approval justify adding it.

## 3.1 Essential logical field contract

This table is the authoritative MVP field inventory. “Required” and “optional” describe the logical record, not PostgreSQL nullability syntax. All primary and foreign keys use UUIDs. Do not persist bearer credentials, plaintext join codes, live media, or network secrets.

**Status:** **Confirmed** means required by an accepted decision or rule; **Recommended** is a design recommendation, not an independently approved requirement; **Open** means the field's exact contract needs a decision. A conditional field is required only when its stated condition applies.

| Entity             | Essential fields (key, requiredness, and status)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `User`             | `id` (UUID PK, required, Confirmed); `username` (optional, unique when present, Confirmed); `email` (optional, unique when present, Confirmed); at least one of username/email (required, Confirmed); `fullName` (recommended, required for staff display); `passwordHash` (required only for local-password authentication; hash only, never plaintext, Confirmed); `accountStatus` (`ACTIVE`/`DISABLED`, required, Confirmed); `createdAt`, `updatedAt` (recommended, required).                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Role`             | `id` (UUID PK, required, Confirmed); `code` (required, unique, Confirmed); `name` (required, Recommended); `description` (optional, Recommended); `status` (`ACTIVE`/`INACTIVE`, required, Confirmed); `createdAt`, `updatedAt` (recommended, required). Role codes remain a product decision.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `UserRole`         | `id` (UUID PK, required, Confirmed); `userId`, `roleId`, `assignedBy` (required UUID FKs; `assignedBy` references the assigning `User`, Confirmed); `assignedAt` (required, Confirmed); `revokedBy`, `revokedAt` (optional, populated together on revocation, Confirmed). No separate status field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AuthSession`      | `id` (UUID PK, required, Confirmed); `userId` (required UUID FK, Confirmed); `createdAt`, `expiresAt` (required, Confirmed); `lastUsedAt`, `revokedAt`, `revocationReason` (optional, Recommended). Do not store a refresh-token hash here; `AuthSessionToken` is the sole token-generation record.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AuthSessionToken` | `id` (UUID PK, required, Confirmed); `authSessionId` (required UUID FK, Confirmed); `tokenHash` (required, unique, hash only, Confirmed); `issuedAt`, `expiresAt` (required, Confirmed); `usedAt`, `revokedAt` (optional, Confirmed). Do not add a replacement self-FK: ordered token records and their timestamps suffice for rotation/reuse history.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ClassroomSession` | `id` (UUID PK, required, Confirmed); `teacherId` (required UUID FK to owner `User`, Confirmed); `title` (required, max 200, not blank, Confirmed D30); `description` (optional, Confirmed D30); `capacity` (required 1–150, Confirmed D30); `scopeId` (required UUID FK to `EnforcementScope`, Confirmed D30); `policyProfileId` (optional UUID FK to `PolicyProfile`, `NULL` = no restrictions, Confirmed D30); `joinCodeHash` (required protected verifier, Confirmed); `joinCodeExpiresAt` (required instant the current code stops working, Confirmed D29); `admissionMode` (`AUTO`/`MANUAL`, required and chosen at creation, Confirmed); `classroomState` (required, Confirmed); `openedAt`, `endedAt` (optional until transition, Confirmed); `createdAt`, `updatedAt` (recommended, required). Do not duplicate broadcast state, SFU room ID, or media-closure outcome here. |
| `Participant`      | `id` (UUID PK, required, Confirmed); `classroomSessionId` (required UUID FK, Confirmed); `identityReference` (required opaque classroom-scoped reconnect reference, Recommended; exact browser-reset behavior Open); `displayName` (required for new or changed rows, D32); `admissionState`, `connectionState` (required independent state dimensions, Confirmed); `requestedAt`, `admittedAt`, `rejectedAt`, `blockedAt`, `removedAt`, `lastSeenAt` (required when the corresponding event occurs; lifecycle timestamps, Recommended); `createdAt`, `updatedAt` (recommended, required). Exclude unverified `claimedStudentId` and `decisionReference`.                                                                                                                                                                                                                            |
| `BroadcastSession` | `id` (UUID PK, required, Confirmed); `classroomSessionId` (required UUID FK, Confirmed); `sfuRoomReference` (required protected/opaque provider reference, Recommended); `publicationReference` (optional, Recommended); `broadcastState` (required, Confirmed); `publicationVersion` (required, Recommended for stale-response protection); `startedAt`, `endedAt` (optional until transition, Confirmed); `createdAt` (recommended, required). Do not duplicate `publisherId`; publisher authorization derives from the owning classroom.                                                                                                                                                                                                                                                                                                                                          |
| `PolicyProfile`    | `id` (UUID PK, required, Confirmed); `name` (required, Recommended); `description` (optional, Recommended); `status` (`ACTIVE`/`INACTIVE`, required, Confirmed); `createdAt`, `updatedAt` (recommended, required). Creator/owner attribution is omitted; record changes through `AuditEvent` when needed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `PolicyVersion`    | `id` (UUID PK, required, Confirmed); `profileId` (required UUID FK, Confirmed); `versionNumber` (required, unique within profile, Confirmed); `content` (required immutable policy-rule document; representation is a physical design choice, Open); `createdAt` (required, Recommended). Omit `createdBy`; actor attribution belongs in `AuditEvent` if required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `EnforcementScope` | `id` (UUID PK, required, Confirmed); `name`, `adapterType`, `networkSelector` (required, Recommended); `secretReference` (optional protected reference, never a secret value, Confirmed); `status` (`ACTIVE`/`INACTIVE`, required, Confirmed); `createdAt`, `updatedAt` (recommended, required). Omit `capabilityReference` until an adapter requirement defines its meaning.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `UserScopeGrant`   | `id` (UUID PK, required, Confirmed); `userId`, `scopeId`, `grantedBy` (required UUID FKs; `grantedBy` references the assigning `User`, Recommended); `grantedAt` (required, Confirmed); `revokedBy`, `revokedAt` (optional, populated together on revocation, Confirmed). Do not add a redundant status field; active means `revokedAt` is absent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `PolicyLease`      | `id` (UUID PK, required, Confirmed); `classroomSessionId`, `scopeId`, `policyVersionId` (required UUID FKs, Confirmed); `originalConfiguration`, `ownedChanges` (JSONB direction, required before external mutation and optional before snapshot capture, Confirmed); `leaseState` (required, Confirmed); `expiresAt` (required for a temporary lease, Confirmed); `createdAt`, `updatedAt` (recommended, required). Omit duplicated `desiredState` and `lastOperationId`; derive desired rules from the selected version and latest operation from its child records.                                                                                                                                                                                                                                                                                                               |
| `PolicyOperation`  | `id` (UUID PK, required, Confirmed); `policyLeaseId` (required UUID FK, Confirmed); `operationId` (required idempotency key, Recommended); `action`, `requestedState`, `resultState` (required, Confirmed); `acceptedState`, `observedState`, `verifiedState` (optional until each stage occurs, Confirmed); `retryCount` (required, Recommended); `requestedAt` (required, Recommended); `completedAt`, `verifiedAt`, `externalOperationReference` (optional until terminal/adapter response, Recommended). No secrets in references/evidence.                                                                                                                                                                                                                                                                                                                                      |
| `ClassOperation`   | `id` (UUID PK, required, Confirmed); `classroomSessionId` (required UUID FK, Confirmed); `participantId`, `broadcastSessionId` (optional UUID FKs, Recommended targets); `operationId`, `action`, `progressState`, `resultState`, `startedAt`, `updatedAt` (required, Confirmed); `requestedVersion` (optional, Recommended for stale-response protection); `completedAt`, `verifiedAt`, `externalOperationReference` (optional until terminal/adapter response, Recommended). An operation is classroom-wide when both targets are absent; otherwise exactly one target is set.                                                                                                                                                                                                                                                                                                     |
| `AuditEvent`       | `id` (UUID PK, required, Confirmed); `actorKind` (`USER`/`SYSTEM`/`SERVICE`, required, Confirmed); `actorUserId` (optional UUID FK, required when `actorKind = USER`, Recommended); `actorReference` (required for `SYSTEM`/`SERVICE`, Recommended); `initiatorKind`, `initiatorId` (optional typed reference pair, Recommended); `action`, `occurredAt`, `outcome` (required, Confirmed); `classroomSessionId`, `scopeId`, `operationId` (optional references, Confirmed); no free-form metadata field by default to avoid unnecessary sensitive data.                                                                                                                                                                                                                                                                                                                              |

### Recommended field dispositions

- `AuthSession.refreshTokenHash` is excluded because it duplicates the per-generation hash in `AuthSessionToken`.
- `AuthSessionToken.replacedByTokenId` is excluded because token history, timestamps, and atomic rotation are sufficient; a self-reference adds cyclic update/deletion complexity without a confirmed query need.
- `UserScopeGrant.status` is excluded because revocation timestamp already distinguishes an active grant from a revoked one. Keep revocation actor/timestamp paired.
- `Participant.decisionReference` is excluded; the participant is already the optional target of `ClassOperation`, and `AuditEvent.operationId` can correlate history without a redundant pointer.
- `Participant.claimedStudentId` is excluded because it is unverified and unnecessary for classroom-local membership. `identityReference` remains an opaque local reference; it does not assert verified identity.
- `BroadcastSession.publisherId` is excluded because the teacher is derived through `BroadcastSession.classroomSessionId -> ClassroomSession.teacherId`; a second owner field could disagree. If a distinct authorized publisher becomes a requirement, revisit it.
- `ClassroomSession.mediaRoomId`, `publicationState`, `publicationVersion`, and `mediaClosureOutcome` are excluded; broadcast-specific identity/state/version belongs to `BroadcastSession`, while closure work/evidence belongs to `ClassOperation`.
- `PolicyProfile.createdBy` and `PolicyVersion.createdBy` are omitted absent a specific attribution requirement; `AuditEvent` can record profile/version changes. System-created versions therefore do not need a synthetic `User`.
- `PolicyLease.desiredState` duplicates immutable `PolicyVersion.content`; `lastOperationId` duplicates a derivable child relationship and introduces a cyclic pointer. Both are excluded.
- `AuditEvent.metadata` is omitted from the essential model. Add only an allow-listed, secret-free payload if a concrete audit requirement cannot be met by typed fields.

## 4. Detailed Entity Definitions

### `User`

**Purpose:** Represents a permanent staff account and the human actor used for classroom ownership and audit attribution. Guest students remain `Participant` records in the MVP proposal.

**Existing attribute:** `id`.

**Confirmed identity decisions:** Staff may log in using either username or email; each present identifier is unique and at least one must be present. Main entity IDs and their foreign keys use UUIDs. Case normalization remains a physical design detail.

**Essential fields:** `id`, optional `username`, optional `email`, recommended `fullName`, conditional `passwordHash`, `accountStatus` (`ACTIVE`/`DISABLED`), `createdAt`, and `updatedAt`. At least one of username/email must be present. Do not duplicate `disabledAt`; account lifecycle is represented by status and retained audit evidence.

**Relationships:** A user may own zero or many classrooms, hold zero or many roles through `UserRole`, have zero or many staff authentication sessions, and receive zero or many enforcement-scope grants. Actor references in `AuditEvent` may refer to a user when `actorKind` is `USER`.

**Lifecycle and authorization:** When staff leave, set the account to `DISABLED`, deny login and authenticated actions, and revoke active `AuthSession` and refresh-token records. The account is not physically deleted; its classroom ownership and historical attribution remain. An inactive account cannot authorize through otherwise-active role assignments. Use `AuditEvent` for the disable actor/time rather than adding a duplicate `disabledAt` field.

**MVP status:** Included staff entity; permanent student accounts are deferred. `User` and `Role` are separate entities by confirmed design decision.

**Unresolved:** Staff provisioning, authentication mechanism/account recovery, and whether the role catalog includes `STU`. The PDF proposes `SYS`, `TCH`, and `NET` for its MVP; the requirements role draft also describes `STU`, while the PDF places registered students in a future release.

### `Role`

**Purpose:** Represents a predefined application responsibility independently from an individual account.

**Essential fields:** UUID `id`, unique stable `code`, `name`, optional `description`, `status` (`ACTIVE`/`INACTIVE`), and recommended `createdAt`/`updatedAt`. There is no separate `deactivatedAt`; the state change and actor are captured in audit history. Role codes and the permission matrix remain unresolved; no dynamic/custom role creation is justified.

**Relationships:** A role may be assigned to zero or many users through `UserRole`; each `UserRole` refers to exactly one role.

**Lifecycle and authorization:** Inactive roles cannot receive new assignments or authorize actions. On role deactivation, revoke its active assignments where applicable and retain each assignment with its revocation actor and time. Preserve the role record and historical references. Role policy is enforced by the backend; a role does not grant access to every classroom or enforcement scope. No separate `Permission` entity is currently recommended; keep the fixed action policy in application logic unless editable permissions become a requirement.

**MVP status:** Separate logical entity is confirmed. Whether role records are seeded/static and which codes are in the MVP remain unresolved. Role assignment functionality is not implemented.

### `UserRole`

**Purpose:** Represents an explicit assignment between a user and a role.

**Confirmed relationship:** `User` and `Role` have a many-to-many relationship: one user may have multiple roles, and one role may belong to multiple users. `UserRole` is the junction entity. This confirms the logical data relationship only.

**Confirmed lifecycle information:** Preserve each assignment after revocation, with the assigning user and assignment timestamp, and the revoking user and revocation timestamp when revoked. `userId` is the recipient; `assignedBy` and `revokedBy` identify the distinct actors. These actor references point to `User`; `assignedBy` is required, while `revokedBy` and `revokedAt` are absent while active and populated together on revocation.

**Confirmed key direction:** Use a UUID `id` primary key, not `(userId, roleId)`. A composite primary key would prevent keeping a revoked assignment and inserting a later assignment for the same user/role pair. Recommend uniqueness for one active assignment per `(userId, roleId)`; a partial unique index on rows with `revokedAt IS NULL` is a PostgreSQL implementation candidate, with transactional validation if that constraint is unavailable. Reassignment creates a new row and preserves the old row.

**Relationships/cardinality:** Each assignment belongs to exactly one recipient `User` and one `Role`, and exactly one assigning `User`. A revoked assignment has exactly one revoking `User`; an active assignment has none. Each of these users and each role may relate to zero or many assignment rows.

**Integrity and authorization:** Only rows with no `revokedAt` for an `ACTIVE` role and an `ACTIVE` user may grant authorization. Keep `revokedBy` and `revokedAt` consistently null or populated together. Do not delete an assignment to revoke it. Role changes must be authorized and audited.

**MVP status:** The many-to-many relationship, UUID primary key, historical lifecycle, and at-most-one-active-assignment rule are confirmed logical requirements. A PostgreSQL partial unique index or equivalent transaction constraint is a physical design choice. No role-assignment functionality is implemented.

### `AuthSession`

**Purpose:** Represents one staff login session on one device, not a permanent user identity and not a JWT access token.

**Essential fields:** UUID `id`, required `userId`, `createdAt`, and `expiresAt`; optional `lastUsedAt`, `revokedAt`, and `revocationReason`. One record represents one login/device. Individual refresh-token hashes belong only to `AuthSessionToken`; do not store a duplicate active-token hash here. Never persist access JWTs.

**Relationships/cardinality:** Each session belongs to exactly one `User`; a user may have zero or many sessions/devices. Each session has one or more refresh-token-generation records, retained as hashes for replay detection through the applicable expiry window.

**Confirmed lifecycle and security:** Only unexpired, unrevoked sessions for an active account may renew access. Disabling a user revokes every active session and its active refresh tokens. Each successful refresh consumes the presented token and creates a successor atomically; consumed/replaced, expired, or revoked tokens cannot be used again. Reuse of a consumed token is detected and revokes the affected session and its remaining refresh credentials. Never store plaintext refresh tokens. Session expiration/revocation does not itself invalidate an already-issued access JWT unless request authorization also checks current account/session state or the JWT expires.

**MVP status:** Included. Rotation, expiry, reuse detection, session/device granularity, non-persistence of access JWTs, and safely handling simultaneous legitimate refreshes are confirmed. D22 sets a 15-minute access JWT and an eight-hour session and refresh token. Both cookies are host-only, Secure, HttpOnly and SameSite=Strict. Device metadata, immediate access-JWT invalidation and refresh concurrency remain open. A single mutable refresh-token hash on `AuthSession` is insufficient for detecting a previously consumed token after rotation.

### `AuthSessionToken`

**Purpose:** Retains a hash-only record of each refresh-token generation belonging to one `AuthSession`, allowing the backend to detect reuse.

**Essential fields:** UUID `id`, required `authSessionId`, unique `tokenHash`, `issuedAt`, and `expiresAt`; optional `usedAt` and `revokedAt`. `usedAt` records consumption/replacement. A replaced-by self-FK is not required: the hash-only token history and timestamps support replay detection without adding a cyclic lineage relationship.

**Relationships:** Each token record belongs to exactly one `AuthSession`; a session has one or more token-generation records over its lifetime.

**Lifecycle:** In one database transaction, validate the presented token hash, mark it consumed/replaced, and record its successor. A later presentation of a consumed hash is reuse: revoke the parent session and its remaining refresh credentials, then require re-authentication. Expired and revoked records remain according to the configurable authentication-history retention category; retain consumed hashes through the period needed to detect reuse before expiry. No raw token is retained.

**Status:** Included in the confirmed MVP inventory. Row-per-token history is the logical model. Retention and safe concurrent refresh behavior are required; exact transaction/locking details remain physical implementation details. Never retain token plaintext.

### `ClassroomSession`

**Purpose:** Central entity for classroom ownership and class lifecycle. Admission, each broadcast, and policy restoration have separate lifecycles.

**Essential fields:** UUID `id`, required `teacherId`, required `title`, optional `description`, required `capacity` (1–150), required `scopeId`, optional `policyProfileId`, protected `joinCodeHash`, required `joinCodeExpiresAt`, `admissionMode` (`AUTO` or `MANUAL`, selected at creation), `classroomState`, optional `openedAt`/`endedAt`, and recommended `createdAt`/`updatedAt`. The `teacherId` comes from authenticated server identity, never client input. Do not store a plaintext join code or duplicate broadcast state, SFU room reference, publication version, or media-closure outcome here.

**Relationships:** One `User` may own zero or many classrooms; each classroom has exactly one owner. Each classroom runs on exactly one `EnforcementScope` chosen at creation, and a scope holds at most one `CREATED`/`OPEN`/`ENDING` classroom (D30, MVP-D07). A classroom may name one `PolicyProfile` to apply at Start class; the approved version is pinned on the `PolicyLease` then. A classroom contains zero or many participants, has zero or many broadcast records over time, has zero or many policy leases, and may have zero or many class operations and audit events. These historical child relationships do not imply cascading deletion.

**Lifecycle/workflow:** `Created → Open → Ending → Ended`. Ending rejects joins and publishing; set `Ended` and `endedAt` after the required class/media closure result is recorded. Preserve ended classrooms and their participant, broadcast, policy, operation, and audit history. Network-policy restoration may remain pending after the class ends; do not delete the classroom or its records to resolve that state.

**Authorization implications:** A teacher must have TCH authority and own the target classroom. A valid join code only locates/verifies a classroom; it grants neither participant admission nor media access. Backend checks must reject cross-teacher access.

**MVP status:** Existing central entity. `BroadcastSession` remains a separate accepted entity, recording each broadcasting period within the classroom.

**Join-code expiry and rotation (D29):** A code works only while the classroom is active and before `joinCodeExpiresAt`. Validity is 120 minutes by default and the teacher can choose another period. Rotation replaces `joinCodeHash` and restarts the period; the previous code stops working at once.

**Unresolved:** Create-versus-open semantics and active-code uniqueness (D02). D30 settles capacity (1–150 per class) and the scope question: a classroom stores its chosen scope directly (`scopeId`), reversing the earlier decision not to adopt the PDF's `ClassroomSession.networkScopeId`. `PolicyLease` still records what was actually applied to the scope.

### `Participant`

**Purpose:** Represents one student's classroom-specific join/admission relationship. It is not a permanent student account.

**Essential fields:** UUID `id`, required `classroomSessionId`, opaque classroom-scoped `identityReference`, independent `admissionState` and `connectionState`, required `displayName` (D32), request/admission/rejection/block/removal timestamps when those events occur, `lastSeenAt`, and recommended `createdAt`/`updatedAt`. Do not store an unverified claimed student ID or a `decisionReference`; operation and audit correlation cover those histories without an extra pointer.

**Relationships:** Each participant belongs to exactly one `ClassroomSession`; a classroom may have zero or many participants. A participant may be the target of zero or many class operations. Its identity must not be treated as globally unique.

**Lifecycle/workflow:** A join creates a pending participant; admission/rejection changes its admission state. Disconnect changes connection state only. Removal or blocking changes admission state, records the corresponding `removedAt` or `blockedAt`, and never physically deletes the participant. It prevents future media credential renewal; the backend immediately requests SFU revocation and verifies the outcome. Failures remain unresolved and recoverable. Reconnect lookup must resolve to the existing classroom-scoped participant so a removed/blocked decision cannot be bypassed by creating another row.

**Authorization implications:** A valid join code is not admission. Admission and media authorization are separate. The backend issues short-lived, narrowly scoped SFU credentials only after checking that the participant is `ADMITTED` and the classroom and broadcast are in states that allow media access. Student credentials are subscribe-only; students cannot publish.

**MVP decision:** Keep admission state on `Participant`; do not add a separate `AdmissionRequest` entity. One participant row represents the class-local membership/admission lifecycle; independent repeated-request history is not required.

**Trade-off:** A separate `AdmissionRequest` could preserve multiple requests, cancellations, rejection reasons, and review history independently of membership. It is not necessary for the current MVP; reconsider only if that separate history becomes a concrete requirement.

**Identity limitation:** Reconnect/block matching after browser storage is cleared remains unresolved. `identityReference` is an opaque classroom-scoped key, not verified identity. Do not add a claimed student ID, permanent student identity, or global blocklist to the MVP without an approved requirement. D32 approves one exception: an optional `studentReference` that the student types, used only to match the expected roster. It is never proof of identity.

**State dimensions:** Admission: `PENDING`, `ADMITTED`, `REJECTED`, `REMOVED`, `BLOCKED`. Connection: `CONNECTED`, `DISCONNECTED`. These remain independent; e.g. a blocked participant may remain connected while SFU revocation is pending.

### `ParticipantSession` — evaluated, deferred

**Purpose:** A separate session would represent one temporary participant credential or device connection, not classroom membership.

**Relationships if introduced:** Each session would belong to exactly one `Participant`; a participant could have zero or many sessions.

**MVP decision:** Do not include a separate `ParticipantSession` entity. The current model needs classroom-scoped participant membership, not independently tracked student devices/sessions. Check participant admission/block state before reconnect and SFU credential renewal.

**Reconsideration:** A separate per-device entity may be justified by an approved requirement for concurrent devices or independently expired/revoked/audited student connections. It is not part of this MVP inventory.

### `ExpectedRosterEntry` and `AttendanceRecord` — added by D32

**Purpose:** `ExpectedRosterEntry` is one student the teacher expects in one class. `AttendanceRecord` is that student's attendance result. Neither gives access to the class or acts as an account.

**Roster entry fields:** `id`, `classroomSessionId`, `name` (required, max 200), `studentReference` (optional, such as `WPA-051`), `source` (`MANUAL` or `CSV`), `createdBy`, `removedAt` and `removedBy` (set together), `createdAt`, `updatedAt`.

**Attendance fields:** `id`, `classroomSessionId`, `rosterEntryId`, `participantId` (optional until matched), `firstRequestedAt`, `automaticStatus` (`PRESENT`, `LATE`, `PENDING`, `ABSENT`), then `correctedStatus` (`PRESENT`, `LATE`, `ABSENT`), `correctionReason`, `correctedBy` and `correctedAt` (set together), `createdAt`, `updatedAt`.

**Relationships:** A classroom has zero or many roster entries. An entry has zero or one attendance record. A record may point to one participant of the same classroom.

**Business rules:** A student reference is unique among the active entries of one class. A repeated name needs a reference. Taking a student off the list sets `removedAt` and keeps the entry and its record. The automatic and corrected results are kept side by side. `ClassroomSession.attendanceFinalisedAt` and `attendanceFinalisedBy` record finalisation, which locks the roster. One participant must not count for two active entries; the application checks this under the classroom row lock when matching. An entry with no record is Pending.

### `SystemSetting` — added by D33

**Purpose:** The defaults for new classes that a System Administrator can change on the settings screen (UI28).

**Fields:** `id` (always 1), `defaultCapacity` (1–150, starts at 60), `defaultAdmissionMode` (`AUTO` or `MANUAL`, starts at `MANUAL`), `askStudentReference` (starts off), `updatedBy` (optional), `createdAt`, `updatedAt`.

**Business rules:** There is always exactly one row, made by the migration. A change applies to classes created afterwards; existing classes keep their own values. The settings API reads and writes it (T16.107); class creation does not use it yet.

### `BroadcastSession`

**Purpose:** Represents one screen/audio broadcast lifecycle and its SFU room/publication references, independently from classroom admission and classroom lifecycle.

**Candidate attributes:** UUID `id`, UUID `classroomSessionId`, SFU room reference, optional publication reference, `broadcastState`, `startedAt`, and `endedAt`. A publication revision may be used for stale-response protection. Track/source and audio booleans remain dependent on D08/D09 and are not assumed as approved fields.

**Relationships/cardinality:** Each broadcast belongs to exactly one classroom; a classroom may have zero or many broadcasts over time. Only one may be active for a classroom at a time.

**Authorization implications:** The teacher may publish only when the authenticated TCH owns the classroom and the class/broadcast states permit it. The teacher identity is derived through the owning classroom; do not duplicate `teacherId` on the broadcast as a second source of ownership. Admitted participants receive short-lived subscribe-only SFU credentials from the backend after current state checks.

**MVP decision:** Retain `BroadcastSession` as a separate entity. It records each broadcasting period within a classroom, keeping pause/stop/restart and SFU verification state independent and preserving broadcast-period history without storing media content.

**Alternative considered:** Storing publication state directly on `ClassroomSession` would be simpler only if there were no need to record separate broadcasting periods. That alternative is not adopted; it does not replace the accepted `BroadcastSession` entity.

### `MediaGrant` — deferred

**Purpose if introduced later:** A persistent `MediaGrant` would record a narrowly scoped, time-bounded SFU subscription entitlement for an admitted participant. Persistent media-grant records are deferred and are not part of the proposed MVP logical ERD.

**MVP behavior:** The backend issues short-lived SFU credentials after checking participant admission, classroom state, and broadcast state. Student credentials are subscribe-only; teacher publishing requires teacher role and classroom ownership. Credentials are not persisted as `MediaGrant` rows, and raw signed credentials must not be stored.

**Admission boundary:** Admission permits consideration for media access; it does not itself grant media access. Every credential issuance or renewal requires a fresh backend check of current participant, classroom, broadcast, and permission state.

**Removal and expiry:** Removing/blocking a participant or ending the classroom prevents future credential issuance or renewal and requires immediate SFU access revocation followed by verification. Short-lived credentials are an additional safety measure, not a substitute for the confirmed revocation action. Failure remains unresolved and is tracked/retried through `ClassOperation`; do not claim success without SFU confirmation.

**Reconsideration:** Add persistent grant records only if an approved requirement needs durable per-grant history or independently auditable revocation beyond short-lived SFU credentials and `ClassOperation` outcomes.

### `PolicyProfile`

**Purpose:** Provides a named reusable container for policy versions.

| Attribute | Meaning                     | Example       | Required? | Notes                                                                                                                                    |
| --------- | --------------------------- | ------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | Profile key                 | `exam-policy` | Yes       | Primary key.                                                                                                                             |
| `name`    | Human-readable profile name | `Exam Mode`   | Yes       | Non-unique display name unless chosen.                                                                                                   |
| `status`  | `ACTIVE`/`INACTIVE` status  | `ACTIVE`      | Required  | Inactive profiles cannot be selected for new classrooms; retained versions and existing leases remain usable for completion/restoration. |

**Relationships:** Has zero or many `PolicyVersion` records; each version belongs to exactly one profile. An empty profile is valid in the logical model, but cannot be selected for a lease until it has a version.

**Lifecycle/workflow:** An administrator edits an active profile and creates a new version. Marking a profile `INACTIVE` prevents new classrooms from selecting it but does not delete its versions or invalidate leases already referencing them. Existing leases can complete restoration. Saving a profile is not applying a policy.

**Business rules:** New versions may replace the current desired version for future applications; they must not change an already-applied version.

### `PolicyVersion`

**Purpose:** Stores an immutable policy configuration version.

**Real-world example:** Exam Mode Version 1 remains attached to Classroom 1 after Version 2 is created.

| Attribute       | Meaning                                 | Example                   | Required? | Notes                                                                                                               |
| --------------- | --------------------------------------- | ------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| `id`            | Immutable version key                   | `exam-v1`                 | Yes       | Primary key.                                                                                                        |
| `profileId`     | Owning profile                          | `exam-policy`             | Yes       | Foreign key.                                                                                                        |
| `versionNumber` | Human/order identifier                  | `1`                       | Yes       | Unique within the profile.                                                                                          |
| `content`       | Complete immutable policy-rule document | Structured policy content | Yes       | JSONB with `defaultMode`, `blockedDomains` and `allowedDomains` (D34). The rules are not repeated in another table. |
| `createdAt`     | Creation timestamp                      | Timestamp                 | Yes       | Immutable history evidence.                                                                                         |

**Relationships:** Belongs to one profile and may be selected by policy leases.

**Business rules:** `PolicyVersion` records and their `content` are immutable. A policy update creates a new version; never overwrite or automatically delete an old version. Existing leases continue referencing their selected version. Editing a profile creates a new version. Leases refer to a specific version rather than silently referring to the mutable profile. Attribute creator actions to `AuditEvent` when needed rather than requiring `createdBy` on this entity.

### `EnforcementScope`

**Purpose:** Identifies an authorized network target, adapter capabilities, and secret reference.

| Attribute         | Meaning                                   | Example                           | Required?   | Notes                                                                                                     |
| ----------------- | ----------------------------------------- | --------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------- |
| `id`              | Scope key                                 | `scope-campus-a`                  | Yes         | Primary key.                                                                                              |
| `adapterType`     | Approved enforcement adapter              | Logical adapter name              | Yes         | Do not assume a product implementation.                                                                   |
| `networkSelector` | Authorized target identifier              | Configured network zone           | Yes         | Meaning depends on approved integration.                                                                  |
| `secretReference` | Reference to protected adapter credential | Key-vault/configuration reference | Optional    | Never store plaintext credentials.                                                                        |
| `status`          | Scope availability                        | `ACTIVE`                          | Required    | `INACTIVE` blocks new leases and ordinary operations; scope grants remain a separate authorization check. |
| `createdAt`       | Creation timestamp                        | Timestamp                         | Recommended | Tracks scope history.                                                                                     |
| `updatedAt`       | Last scope update                         | Timestamp                         | Recommended | Tracks scope history.                                                                                     |

**Relationships:** Can have many grants and many policy leases over time. One lease can be active at a time. Historical grants, leases, operations, and audit links restrict physical deletion.

**Lifecycle and business rules:** Deactivate an unused scope rather than delete it. `INACTIVE` prevents new leases and ordinary policy operations. Normal deactivation is allowed only after every lease has verified restoration and no unresolved lease owns temporary changes. Do not deactivate a scope with an unresolved lease. An emergency deactivation requires an explicitly approved recovery procedure establishing that no owned changes remain or recording a safe recovery; preserve the lease and operation evidence. Permit only recovery work tied to the existing lease during this exception. Scope authorization remains separate from an administrator's role and must be rechecked.

### `UserScopeGrant` — confirmed MVP authorization junction

**Purpose:** Represents independent administrator-to-network-scope authorization for one or many scopes. Its inclusion in the MVP inventory is confirmed.

**Why necessary:** `User.role(s)` cannot express “administrator A may act on Scope S1 but not Scope S2,” while one scope may be managed by many administrators.

| Attribute   | Meaning              | Example          | Required? | Notes                               |
| ----------- | -------------------- | ---------------- | --------- | ----------------------------------- |
| `id`        | Grant record key     | UUID             | Yes       | UUID primary key.                   |
| `userId`    | Authorized user      | `usr-12`         | Yes       | Foreign key to `User`.              |
| `scopeId`   | Authorized scope     | `scope-campus-a` | Yes       | Foreign key to `EnforcementScope`.  |
| `grantedBy` | User assigning scope | `usr-admin-2`    | Yes       | Required FK to `User`.              |
| `grantedAt` | Grant timestamp      | Timestamp        | Yes       | Audit evidence.                     |
| `revokedBy` | User revoking scope  | `usr-admin-3`    | Optional  | Set together with `revokedAt`.      |
| `revokedAt` | Revocation timestamp | Timestamp        | Optional  | Supports historical grant evidence. |

**Relationships:** Many users can be authorized for many scopes through this junction.

**Lifecycle/workflow:** Scope authority is created, checked, and revoked by the approved administrator process. Only one grant for a `(userId, scopeId)` pair can be active. Revoke a grant by recording `revokedBy` and `revokedAt`, not by deleting its history; a later grant creates a new history row. Active state is derived from the absence of `revokedAt`; no duplicate status field is needed.

**Authorization rules:** A `NET` role alone grants no scope access. Every human network operation checks an active grant for the exact `EnforcementScope` at request and mutation time. System recovery is restricted to an already-authorized lease and must not become arbitrary scope access.

**MVP status:** Included. One active grant per `(userId, scopeId)` is allowed; revocation preserves history, and a later grant creates a new row. The physical uniqueness mechanism and treatment of in-flight operations after grant revocation remain implementation-level details. It is not implemented.

### `PolicyLease`

**Purpose:** Tracks a temporary policy application for a specific session and scope and preserves enough ownership/restoration information to reconcile and retry safely.

| Attribute               | Meaning                                                                                              | Example          | Required?                     | Notes                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `id`                    | Lease key                                                                                            | `lease-55`       | Yes                           | Primary key.                                                                                                                   |
| `scopeId`               | Enforcement scope                                                                                    | `scope-campus-a` | Yes                           | Foreign key.                                                                                                                   |
| `classroomSessionId`    | Classroom owning the temporary policy                                                                | `cls-101`        | Yes                           | Foreign key.                                                                                                                   |
| `policyVersionId`       | Selected immutable policy version                                                                    | `exam-v1`        | Yes                           | Foreign key to `PolicyVersion`.                                                                                                |
| `originalConfiguration` | Baseline configuration observed before ClassroomCast changes                                         | JSONB snapshot   | Yes before mutation           | PostgreSQL JSONB is the accepted storage direction; a complete snapshot alone is not proof of safe ownership or restoration.   |
| `ownedChanges`          | Changes attributable to ClassroomCast                                                                | JSONB change set | Yes before mutation           | PostgreSQL JSONB is the accepted storage direction; use this ownership evidence to avoid removing unrelated school IT changes. |
| `leaseState`            | Overall temporary-policy lifecycle: Applying, Verified, Degraded, Restoring, Restored, or Unresolved | `VERIFIED`       | Agreed lifecycle              | Exact state names remain proposed.                                                                                             |
| `expiresAt`             | Required temporary expiry time                                                                       | Timestamp        | Required for temporary leases | Exact schedule and missed-run behavior remain unresolved.                                                                      |
| `createdAt`             | Lease creation timestamp                                                                             | Timestamp        | Recommended                   | Durable history.                                                                                                               |
| `updatedAt`             | Most recent lease state update                                                                       | Timestamp        | Recommended                   | Supports recovery queries.                                                                                                     |

**Relationships:** Belongs to one scope and one class; selects one immutable version; has policy operations.

**Lifecycle/workflow:** Persist intent, JSONB baseline, and owned-change data before external mutation. Detect external changes and reconcile; restore only ClassroomCast-owned changes, never blindly overwrite unrelated administrator changes. Apply, observe, verify, expire, restore, and reconcile as separate stages.

**Responsibility boundary:** The lease owns the overall temporary-policy relationship and restoration lifecycle. Individual requested/accepted/observed/verified evidence belongs to `PolicyOperation`. Derive the latest operation from its child records; do not keep a second pointer or copy of operation evidence on the lease.

**Business rules:** Only one active lease may exist per scope. A second classroom requesting that scope is rejected or queued until release. Restore only owned changes and reconcile external drift. An adapter acceptance is not verification.

**Active-state rule:** `Applying`, `Verified`, `Degraded`, `Restoring`, and `Unresolved` remain active and keep the scope occupied because ClassroomCast-owned changes may still exist or cannot be safely reconciled. `Restored` releases the scope only after restoration is verified and no unresolved owned changes remain. `Degraded` or `Unresolved` must not be released solely because the classroom ended or the lease expired. Never delete unresolved leases.

**Expiry design:** The existing workflows support expiry as a trigger rather than proof of completion. When `expiresAt` is reached, a recovery worker should create or resume a `PolicyOperation` with action `RESTORE` and retain the lease as `Restoring`; expiry itself does not mean restoration succeeded. The exact action naming and trigger record are proposed. A separate action name may be used when the team needs to distinguish manual restoration from expiry-triggered restoration, but the current requirements do not require a separate entity.

### `PolicyOperation`

**Purpose:** Provides durable, policy-specific operation intent and result so apply/restore work can retry safely after a restart.

| Attribute                    | Meaning                                    | Example            | Required?   | Notes                                       |
| ---------------------------- | ------------------------------------------ | ------------------ | ----------- | ------------------------------------------- |
| `id`                         | Operation record key                       | `p-op-301`         | Yes         | Primary key.                                |
| `policyLeaseId`              | Policy lease being operated                | `lease-55`         | Yes         | Foreign key.                                |
| `operationId`                | Stable caller/replay identity              | Idempotency key    | Yes         | Recommended unique within its owning lease. |
| `action`                     | Apply, verify, restore, emergency disable  | `RESTORE`          | Yes         | Policy-specific only.                       |
| `requestedState`             | Requested policy intent                    | `RESTORE_BASELINE` | Yes         | Explicit requested state.                   |
| `acceptedState`              | Adapter acknowledgment                     | `ACCEPTED`         | Optional    | Not evidence of enforcement.                |
| `observedState`              | Read-back result                           | `OBSERVED`         | Optional    | Distinct from accepted and verified states. |
| `verifiedState`              | Verified effective result                  | `VERIFIED`         | Optional    | Distinct from adapter acceptance.           |
| `resultState`                | Pending, Completed, Failed, Unresolved     | `UNRESOLVED`       | Yes         | Honest unknown states remain unresolved.    |
| `retryCount`                 | Durable attempt count                      | `2`                | Recommended | Retry ceilings remain unresolved.           |
| `requestedAt`                | Operation request time                     | Timestamp          | Recommended | Durable ordering.                           |
| `completedAt`                | Terminal operation time                    | Timestamp          | Optional    | Null while work is pending.                 |
| `verifiedAt`                 | Verification time                          | Timestamp          | Optional    | Set only when verification actually occurs. |
| `externalOperationReference` | Safe adapter/provider operation identifier | Opaque reference   | Optional    | No credentials or secrets.                  |

**Relationships:** Many operations belong to one lease.

**Lifecycle/workflow:** Create intent before mutation, update acceptance/observation/verification after external responses, return the stored outcome for a repeated completed operation, and resume unfinished operations after restart. Preserve unresolved records and restoration/conflict evidence until safely resolved and then according to the network-policy operations retention category. Record requesting actor in `AuditEvent` rather than duplicating requester identity here.

**Business rules:** The same operation identity with a different intent is rejected. Completed operations are not repeated merely because a browser retries. Unknown external state remains unresolved.

### `ClassOperation`

**Purpose:** Tracks the progress and result of important classroom, broadcast, and participant operations, including restart-safe work.

**Confirmed design decision:** Include `ClassOperation` in the confirmed MVP logical model. `PolicyOperation` is specific to network policy; `AuditEvent` is historical. Neither replaces durable progress/result tracking for class/media operations.

| Attribute                    | Meaning                                   | Example            | Required?                | Notes                                                            |
| ---------------------------- | ----------------------------------------- | ------------------ | ------------------------ | ---------------------------------------------------------------- |
| `id`                         | Journal record key                        | `c-op-901`         | Yes                      | Primary key.                                                     |
| `operationId`                | Stable operation identity                 | Idempotency key    | Yes                      | Unique with requester and intent.                                |
| `classroomSessionId`         | Target classroom                          | `cls-101`          | Yes                      | Foreign key.                                                     |
| `participantId`              | Participant target when applicable        | `part-88`          | Optional                 | Removal/block/approval target.                                   |
| `broadcastSessionId`         | Broadcast target when applicable          | `bcast-15`         | Optional                 | Foreign key. Must not both be populated with `participantId`.    |
| `action`                     | End, Start, Stop, Remove, Block, etc.     | `STOP_PUBLICATION` | Yes                      | Do not confuse with policy actions.                              |
| `requestedVersion`           | State/publication version at request time | `7`                | Optional for publication | Integer revision prevents stale responses.                       |
| `progressState`              | Requested, Mutating, Verified, Unresolved | `MUTATING`         | Yes                      | Independent checkpoints are allowed.                             |
| `resultState`                | Success, Denied, Failed, Unresolved       | `UNRESOLVED`       | Yes                      | No success-shaped fallback.                                      |
| `startedAt`                  | Operation start time                      | Timestamp          | Yes                      | Recovery evidence.                                               |
| `completedAt`                | Terminal verification time                | Timestamp          | Optional                 | Null until terminal.                                             |
| `updatedAt`                  | Last durable state update                 | Timestamp          | Yes                      | Supports crash recovery.                                         |
| `verifiedAt`                 | External outcome verification time        | Timestamp          | Optional                 | Required before a verified success for externally verified work. |
| `externalOperationReference` | Safe SFU/provider operation identifier    | Opaque reference   | Optional                 | Never store credential or secret material.                       |

**Relationships and target invariant:** Every `ClassOperation` belongs to exactly one `ClassroomSession`; a classroom may have zero or many class operations. A classroom-wide operation has neither `participantId` nor `broadcastSessionId`. A targeted operation has exactly one of them. Both targets must not be populated simultaneously. Any target must belong to the same classroom as the operation.

**Integrity:** This is a logical invariant. Enforce it with a database-level constraint where supported, or transactional backend validation; same-class target ownership must also be verified.

**Lifecycle/workflow:** Persist intent before external work; update overall progress/result as work proceeds; verify outcomes; resume only unfinished operations after restart. Preserve operation results and SFU revocation correlation/evidence according to the classroom-operations retention category. Detailed per-step checkpoints are not stored in a separate MVP entity.

**Business rules:** The operation is scoped to classroom, action, target, and relevant publication version. Recommended idempotency uniqueness is `(classroomSessionId, operationId)`; reuse with a different action/target/version is rejected. Requester identity belongs in `AuditEvent`. A repeated completed operation returns the prior result. Stale responses cannot mutate newer publication or class state. This journal records progress and outcome; corresponding historical audit events remain in `AuditEvent`.

### `ClassOperationStep` — deferred

`ClassOperationStep` would persist individual checkpoints for a multi-step recovery. It is deferred from the MVP to avoid a second operation layer before the required restart/recovery behavior is established. Use `ClassOperation` for overall progress/result and structured application logs for transient diagnostic detail. Reconsider steps only if the MVP must resume distinct independently verifiable substeps that cannot be represented safely by the operation state.

### `AuditEvent`

**Purpose:** Records historical actor/action/resource/outcome evidence. It is not a task queue.

| Attribute            | Meaning                                         | Example                  | Required?   | Notes                                                         |
| -------------------- | ----------------------------------------------- | ------------------------ | ----------- | ------------------------------------------------------------- |
| `id`                 | Event key                                       | `evt-4001`               | Yes         | Primary key.                                                  |
| `actorKind`          | `USER`, `SYSTEM`, or `SERVICE`                  | `SERVICE`                | Yes         | Agreed identity categories.                                   |
| `actorUserId`        | Human actor when `actorKind = USER`             | UUID                     | Conditional | Nullable UUID FK to `User`; required for a user actor.        |
| `actorReference`     | Fixed/system/service actor identity             | `policy-recovery-worker` | Conditional | Required for `SYSTEM`/`SERVICE`; not a user FK.               |
| `initiatorKind`      | User/system/service that triggered the workflow | `USER`                   | Optional    | Distinguishes trigger from executor.                          |
| `initiatorId`        | Initiator identity                              | `usr-12`                 | Optional    | No assumption that it is a human actor.                       |
| `action`             | Mutating or privileged action                   | `BLOCK_PARTICIPANT`      | Yes         | Vocabulary is logical and needs implementation review.        |
| `occurredAt`         | Event timestamp                                 | Timestamp                | Yes         | Index may be needed.                                          |
| `outcome`            | Allowed, denied, completed, failed, unresolved  | `COMPLETED`              | Yes         | Do not record secrets.                                        |
| `classroomSessionId` | Related classroom                               | `cls-101`                | Optional    | Normal FK if present.                                         |
| `scopeId`            | Related enforcement scope                       | `scope-campus-a`         | Optional    | Normal FK if present.                                         |
| `operationId`        | Correlation key to policy or class operation    | `c-op-901`               | Optional    | Logical/correlation reference, not necessarily a foreign key. |

**Relationships:** May refer to a classroom or scope. Actor/initiator references use typed actor kind plus stable ID rather than pretending fixed identities are users.

**Polymorphic integrity:** `actorKind` determines whether `actorUserId` or `actorReference` is populated: `USER` requires the nullable FK `actorUserId`; `SYSTEM`/`SERVICE` require `actorReference` and leave `actorUserId` empty. `initiatorKind`/`initiatorId` remain an optional typed reference pair because initiators may also be system or service processes. Session and scope IDs remain normal foreign keys where present.

**Lifecycle/workflow:** Append after a relevant action or outcome; do not update or delete events during ordinary operation. Retain them according to the configurable security-audit retention category, subject to legal holds and an approved controlled archive/deletion process. Parent deletion must not cascade into audit history.

**Business rules:** Exclude credentials, join codes, room signing material, student personal data, and browsing history. A missing audit event does not prove an operation did or did not occur.

**Non-duplication:** `AuditEvent` records who did what and the historical outcome. It does not own retry state or operation progress. `ClassOperation` and `PolicyOperation` own their respective work state and may be correlated to audit events.

### `DiagnosticEvent` — recommended defer from MVP

The PDF proposes a persistent diagnostic-event table. It is recommended to defer and is not included in this MVP logical model because no concrete requirement establishes database persistence for transient diagnostics. Operational diagnostics, health and transient service errors should use structured application logs and monitoring; `AuditEvent` remains for durable security and business-action history. Reconsider a database entity only if a requirement needs queryable, retained diagnostic evidence distinct from audit and operation records.

## 5. Entity Relationships

| Parent             | Child              | Cardinality                                           | Child foreign key / optionality                                                                                    | Parent can have no children                                                   | Preservation / constraint                         |
| ------------------ | ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| `User`             | `AuthSession`      | `1:N` — `User (1) -> AuthSession (0..N)`              | `AuthSession.userId` required                                                                                      | Yes                                                                           | Retain sessions and revoke on account disable     |
| `AuthSession`      | `AuthSessionToken` | `1:N` — `AuthSession (1) -> AuthSessionToken (0..N)`  | `AuthSessionToken.authSessionId` required                                                                          | Yes                                                                           | Retain hash-only generations for replay detection |
| `User`             | `UserRole`         | `1:N` recipient; separate assigner/revoker references | `UserRole.userId` and `assignedBy` required; `revokedBy` conditional                                               | Yes                                                                           | Retain assignments and revoke in place            |
| `Role`             | `UserRole`         | `1:N`                                                 | `UserRole.roleId` required                                                                                         | Yes                                                                           | Retain role-assignment history                    |
| `User`             | `UserScopeGrant`   | `1:N` recipient; separate grantor/revoker references  | `UserScopeGrant.userId` required; recommended `grantedBy`; optional `revokedBy`                                    | Yes                                                                           | Retain grant/revoke history                       |
| `EnforcementScope` | `UserScopeGrant`   | `1:N`                                                 | `UserScopeGrant.scopeId` required                                                                                  | Yes                                                                           | Retain grant history                              |
| `User`             | `ClassroomSession` | `1:N` — exactly one owner                             | `ClassroomSession.teacherId` required                                                                              | Yes                                                                           | Preserve ended classrooms and ownership           |
| `EnforcementScope` | `ClassroomSession` | `1:N` — at most one active classroom per scope        | `ClassroomSession.scopeId` required (D30)                                                                          | Yes                                                                           | Preserve ended classrooms on the scope            |
| `PolicyProfile`    | `ClassroomSession` | `1:N` — optional on the classroom                     | `ClassroomSession.policyProfileId` optional (D30)                                                                  | Yes                                                                           | Preserve which profile a classroom chose          |
| `ClassroomSession` | `Participant`      | `1:N`                                                 | `Participant.classroomSessionId` required                                                                          | Yes                                                                           | Preserve participant lifecycle history            |
| `ClassroomSession` | `BroadcastSession` | `1:N`                                                 | `BroadcastSession.classroomSessionId` required                                                                     | Yes                                                                           | Preserve each broadcasting period                 |
| `PolicyProfile`    | `PolicyVersion`    | `1:N`                                                 | `PolicyVersion.profileId` required                                                                                 | Allowed by the relationship; profile creation/order remains a workflow choice | Preserve immutable versions                       |
| `ClassroomSession` | `PolicyLease`      | `1:N`                                                 | `PolicyLease.classroomSessionId` required                                                                          | Yes                                                                           | Preserve historical/unresolved leases             |
| `EnforcementScope` | `PolicyLease`      | `1:N`                                                 | `PolicyLease.scopeId` required                                                                                     | Yes                                                                           | Preserve historical/unresolved leases             |
| `PolicyVersion`    | `PolicyLease`      | `1:N`                                                 | `PolicyLease.policyVersionId` required                                                                             | Yes                                                                           | Selected immutable version remains referenced     |
| `PolicyLease`      | `PolicyOperation`  | `1:N`                                                 | `PolicyOperation.policyLeaseId` required                                                                           | Yes                                                                           | Preserve apply/verify/restore/retry evidence      |
| `ClassroomSession` | `ClassOperation`   | `1:N`                                                 | `ClassOperation.classroomSessionId` required                                                                       | Yes                                                                           | Preserve operation progress/result history        |
| `User`             | `AuditEvent`       | `1:N`, actor relationship optional                    | `AuditEvent.actorUserId` is required when `actorKind = USER`; otherwise `actorReference` identifies system/service | Yes                                                                           | Audit events are append-only                      |

**Many-to-many relationships:** `User` and `Role` use `UserRole`; `User` and `EnforcementScope` use `UserScopeGrant`. Both junction relationships preserve history and must not be represented as direct foreign-key pairs.

**Assignment attribution references:** In addition to the recipient relationship, each `UserRole.assignedBy` identifies one assigning `User`; `revokedBy` optionally identifies the revoking `User` and is populated with `revokedAt`. The recommended `UserScopeGrant.grantedBy` similarly references the assigning `User`, while optional `revokedBy` identifies the revoker. These actor FKs do not change the junction entities' recipient/scope cardinalities.

**No direct student account relationship:** `Participant` belongs directly to exactly one `ClassroomSession`; it has no direct `User` relationship in the MVP. Students do not require registered `User` accounts.

**Optional operation targets:** `ClassOperation` may target a `Participant`, may target a `BroadcastSession`, or may have neither target for a classroom-wide operation. A targeted operation has one target, never both.

**Optional audit links:** `AuditEvent` may refer to a classroom or scope. Human actor attribution is optional and applies only when `actorKind = USER`; system/service actors do not require a `User`.

**Media boundary:** `BroadcastSession` stores each broadcasting period and its lifecycle/SFU references. Live audio/video and short-lived SFU credentials remain outside relational persistence.

**Not in the MVP ERD:** `AdmissionRequest`, `ParticipantSession`, `ClassOperationStep`, `MediaGrant`, `MediaRevocation`, and `DiagnosticEvent`. `ExpectedRosterEntry` and `AttendanceRecord` were added by D32, and `SystemSetting` by D33.

## 5.1 Essential business constraints

“Logical” rules define valid data regardless of storage technology. “Physical” rules should be enforced with database constraints where practical and validated transactionally by the backend as well. Exact PostgreSQL/Prisma syntax is deferred.

| #   | Rule                                                                                                                                                                                                                          | Fields/entities                                                                 | Rule type and implementation note                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Each present username is unique; each present email is unique; at least one of the two login identifiers exists.                                                                                                              | `User.username`, `User.email`                                                   | Logical requirement; unique constraints are physical. Case normalization/collation remains for physical design.                                                          |
| 2   | Password values are secure hashes only; never persist plaintext.                                                                                                                                                              | `User.passwordHash`                                                             | Confirmed security rule. Required when local-password authentication is used; external-auth credential storage remains outside this model.                               |
| 3   | Role code is unique; inactive roles receive no new assignment and do not authorize.                                                                                                                                           | `Role.code`, `Role.status`                                                      | Logical rule; unique constraint and backend lifecycle authorization.                                                                                                     |
| 4   | At most one active assignment exists for a `(userId, roleId)` pair. `revokedBy` and `revokedAt` are both absent while active and both present when revoked.                                                                   | `UserRole`                                                                      | Logical rule; partial unique index/check or transactional validation. Revoked rows remain; reassignment inserts a new row.                                               |
| 5   | A refresh-token hash is unique. Never persist plaintext; a presented used, revoked, or expired token is rejected. Rotation consumes one generation and creates its successor atomically.                                      | `AuthSessionToken.tokenHash`, `usedAt`, `expiresAt`, `revokedAt`; `AuthSession` | Unique constraint plus transaction/locking. One usable generation per session is a logical invariant. Do not duplicate its hash on `AuthSession`.                        |
| 6   | Account disablement prevents login/actions and revokes active sessions and refresh tokens.                                                                                                                                    | `User.accountStatus`, `AuthSession`, `AuthSessionToken`                         | Logical lifecycle rule; enforce in backend and transactionally propagate revocation.                                                                                     |
| 7   | Required child relationships have a non-null parent FK; no direct `User` relationship exists for `Participant`.                                                                                                               | All FK relationships in §5                                                      | Logical cardinality rule; required UUID FKs are physical. Do not use cascade deletion for retained history.                                                              |
| 8   | At most one active grant exists per `(userId, scopeId)`; `revokedBy` and `revokedAt` are populated together on revocation.                                                                                                    | `UserScopeGrant`                                                                | Logical rule; partial unique index/check or transaction. Active state is derived from absent `revokedAt`.                                                                |
| 9   | `(profileId, versionNumber)` is unique; version content is immutable after creation.                                                                                                                                          | `PolicyVersion`                                                                 | Logical rule; unique constraint plus database permissions/trigger and service protection as appropriate. Updates create a new version.                                   |
| 10  | A lease references exactly one classroom, scope, and immutable policy version. Baseline and owned changes are captured before external mutation; snapshots contain no secrets.                                                | `PolicyLease`                                                                   | Required FKs and logical lifecycle rule; JSONB is the confirmed snapshot direction. Snapshot shape and physical checks are next-stage work.                              |
| 11  | A scope cannot host conflicting active leases simultaneously. An expired or unresolved lease is still active until restoration is verified or approved safe recovery establishes no owned changes remain.                     | `PolicyLease.scopeId`, `leaseState`, `expiresAt`                                | Logical rule; partial unique index or serialization/transactional enforcement. Expiry is not restoration.                                                                |
| 12  | Operation idempotency is scoped to its owning resource: recommend `(classroomSessionId, operationId)` for `ClassOperation` and `(policyLeaseId, operationId)` for `PolicyOperation`. Reuse with different intent is rejected. | `ClassOperation`, `PolicyOperation`                                             | Recommended logical contract; physical unique constraints and payload-comparison behavior are implementation details.                                                    |
| 13  | An ended classroom cannot admit participants or start publication; `endedAt` is set when state becomes `ENDED`.                                                                                                               | `ClassroomSession`, `Participant`, `BroadcastSession`                           | Logical lifecycle rule; enforce transactionally in backend. State/timestamp consistency can additionally use checks.                                                     |
| 14  | Admission and connection states are independent. `BLOCKED`/`REMOVED` participants cannot receive new media credentials; state transitions record relevant timestamps and reconnect resolves to the same classroom membership. | `Participant`                                                                   | Logical authorization/lifecycle rule. Exact timestamp check and reconnect identity mechanism remain open.                                                                |
| 15  | A class operation has no target for classroom-wide work or exactly one of `participantId`/`broadcastSessionId`; targets must belong to its classroom. Verified external success requires verification evidence.               | `ClassOperation`                                                                | Logical rule; target XOR check, same-class composite FK or transactional validation. Provider correlation fields remain optional where no external operation applies.    |
| 16  | `PolicyOperation` keeps requested, accepted, observed, verified, and result states distinct. Adapter acceptance alone never means verified.                                                                                   | `PolicyOperation`                                                               | Logical operation rule; conditional state/timestamp checks are physical follow-up. Unknown outcomes stay unresolved.                                                     |
| 17  | Audit actor kind and identity agree; a human actor references `User`, while system/service actors do not require a user. Events are append-only in ordinary operation.                                                        | `AuditEvent.actorKind`, `actorUserId`, `actorReference`                         | Logical rule; conditional check/FK and backend/database append-only protections. Correlation IDs are not necessarily FKs.                                                |
| 18  | Lifecycle timestamps must agree with states (for example `ENDED`/`endedAt`, revoked assignment/grant actor and time, and operation completion/verification); end/revoke/deactivation does not delete history.                 | All lifecycle entities                                                          | Logical rule; selected pairs can use check constraints, while transitions require transactional backend validation.                                                      |
| 19  | Historical foreign keys must not casually cascade-delete parents or children.                                                                                                                                                 | All retained relationships                                                      | Confirmed preservation rule; recommend `RESTRICT` and controlled purge procedures. A legally authorized retention purge is separate and must preserve required evidence. |

Profile names, scope selector uniqueness, profile ownership, and actor metadata are not made unique or added without a requirement. The exact policy-rule document schema, operation evidence contract, and identity normalization remain next-stage decisions.

## 5.2 Lifecycle, retention, and referential integrity

The lifecycle rules below are confirmed design direction. The specific physical PostgreSQL `ON DELETE` actions remain recommendations until the schema is approved. Ordinary workflows use state changes, not physical deletion. Historical parent rows are retained, and unresolved operations or leases cannot be removed by deleting a parent.

| Relationship / FK                                                                                        | Recommended physical delete behavior | Lifecycle behavior and rationale                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User` → `UserRole.userId`, `assignedBy`, `revokedBy`, `UserScopeGrant.userId`, `grantedBy`, `revokedBy` | `RESTRICT`                           | Disable the user; preserve recipient, assignment, revocation, and scope-grant attribution. Do not cascade history.                                                              |
| `User` → `AuthSession.userId`                                                                            | `RESTRICT`                           | Disable user and revoke sessions/tokens; retain authentication history.                                                                                                         |
| `AuthSession` → `AuthSessionToken.authSessionId`                                                         | `RESTRICT`                           | Retain consumed/replaced/expired/revoked token hashes as required; purge only through the coordinated authentication-retention process.                                         |
| `User` → `ClassroomSession.teacherId`                                                                    | `RESTRICT`                           | A disabled teacher retains classroom ownership and historical attribution. Transfer, if needed, is an explicit business operation, not a delete side effect.                    |
| `Role` → `UserRole.roleId`                                                                               | `RESTRICT`                           | Mark the role inactive and revoke assignments; retain the role and assignment evidence.                                                                                         |
| `ClassroomSession` → `Participant`, `BroadcastSession`, `PolicyLease`, `ClassOperation`                  | `RESTRICT`                           | End the classroom and preserve children. Do not cascade away media, restoration, or operation history.                                                                          |
| `EnforcementScope` → `UserScopeGrant`, `PolicyLease`                                                     | `RESTRICT`                           | Deactivate scope and revoke grants; block deletion while leases or retained history refer to it. Never abandon unresolved owned changes.                                        |
| `PolicyProfile` → `PolicyVersion`                                                                        | `RESTRICT`                           | Mark profile inactive; retain immutable versions and their historical references.                                                                                               |
| `PolicyVersion` → `PolicyLease.policyVersionId`                                                          | `RESTRICT`                           | Preserve the exact version selected by a lease; never overwrite or delete a referenced version.                                                                                 |
| `PolicyLease` → `PolicyOperation.policyLeaseId`                                                          | `RESTRICT`                           | Preserve apply/verify/restore/retry and conflict evidence; unresolved work is never deleted.                                                                                    |
| `ClassroomSession` → `AuditEvent.classroomSessionId`; `EnforcementScope` → `AuditEvent.scopeId`          | `RESTRICT` by default                | Keep the parent while audit evidence references it. A controlled retention purge must coordinate any permitted audit handling; ordinary parent deletion cannot erase the event. |
| `ClassroomSession` → `ClassOperation.classroomSessionId`; participant/broadcast target FKs               | `RESTRICT`                           | Preserve operation identity, target, progress, and revocation evidence. Do not cascade operation history.                                                                       |

`CASCADE` is not recommended for these historical relationships. `SET NULL` is not the default for audit links because it mutates historical context; it may be considered only in an explicitly approved privacy/retention purge that preserves the audit record and satisfies append-only and legal requirements. `AuditEvent.actorUserId` is a conditional user FK; `actorReference` and `initiatorId` are typed non-FK references for system/service actors or correlation.

### Configurable retention categories

Retention is configurable by category, with no fixed duration chosen in this design. A category-specific duration and responsible authority must be approved before deployment. An ended/revoked/deactivated state does not start immediate deletion. Legal holds and school retention requirements prevent archival/deletion until released.

| Category                       | Records covered                                 | Required handling                                                                                                                                |
| ------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| User and account data          | `User`, `Role`, `UserRole`, `UserScopeGrant`    | Disable/deactivate and revoke; preserve ownership and assignment/grant evidence through the approved period.                                     |
| Classroom and participant data | `ClassroomSession`, `Participant`               | End/remove/block by lifecycle state; preserve history and minimal identifiers; prevent deletion while referenced by unresolved work.             |
| Broadcast history              | `BroadcastSession`                              | Preserve each period and its lifecycle/outcome for its configured period.                                                                        |
| Authentication history         | `AuthSession`, `AuthSessionToken`               | Revoke on disable; never store raw tokens; preserve token hashes through the reuse-detection window and the configured history period.           |
| Classroom operations           | `ClassOperation`                                | Preserve progress, result, SFU revocation evidence, and correlation; retain unresolved operations until safely resolved.                         |
| Network policy operations      | `PolicyOperation`                               | Preserve apply/verify/restore/retry and external-change conflict evidence; never delete unresolved operations.                                   |
| Policy versions and leases     | `PolicyProfile`, `PolicyVersion`, `PolicyLease` | Deactivate profiles/scopes rather than delete; preserve immutable versions and leases; retain unresolved leases until an approved safe recovery. |
| Security audit events          | `AuditEvent`                                    | Append-only during ordinary operation; preserve independently of parent rows and apply a separate approved retention/hold process.               |

Archival and eventual deletion/anonymization must be a controlled, auditable process that checks retention category, references, unresolved operations/leases, and legal holds. This logical design does not introduce a generic retention-management entity or subsystem. Retention durations, start events, anonymization rules, storage location for archives, authority, and purge execution controls remain unresolved.

## 6. ERD

See [Database ERD](database-erd.md).

## 7. Important Workflows and Database Interactions

### Disable a staff account and preserve history

1. Change `User.accountStatus` to `DISABLED`; record the actor and event time in append-only `AuditEvent` rather than duplicating a `disabledAt` field.
2. Deny new login and all authenticated actions for the account.
3. Revoke its active `AuthSession` records and invalidate/revoke their active `AuthSessionToken` generations.
4. Preserve the `User`, classroom ownership, role-assignment history, operation history, and audit attribution. Do not cascade-delete dependent rows.

### Revoke and later reassign a role

1. Authorize the role change and verify the role and recipient account are active.
2. On revocation, set `revokedBy` and `revokedAt`; the assignment stops granting authorization immediately.
3. A later assignment inserts a new `UserRole` row. Do not reactivate or overwrite the revoked historical row.
4. Deactivating a role prevents new assignments and revokes its active assignments where applicable, retaining the revoker and timestamp on each.

### Create a classroom

1. Authenticate the teacher and authorize the create action.
2. Derive `teacherId` from the server-side identity; ignore or reject a client-supplied owner.
3. Insert `ClassroomSession` with a protected join-code verifier and initial class state.
4. Keep class opening, broadcast creation, and policy application as separate lifecycle operations.

### Open a classroom

1. Read the owning `User` and `ClassroomSession`.
2. Transition classroom state to open only after the agreed class-start decision and readiness checks succeed.
3. Begin admitting participants and allow publication separately.
4. Applying or verifying a policy remains a separate `PolicyLease`/`PolicyOperation` workflow.

### Student joining

1. Read `ClassroomSession` using the join-code path.
2. Validate code, state, capacity, and existing block.
3. Insert or update the classroom-scoped `Participant` with `PENDING` admission state and minimal identity.
4. A valid code is not admission or media authorization. No separate `AdmissionRequest` row is proposed for the MVP.

### Teacher admitting a student

1. Read `ClassroomSession` and owning teacher.
2. Read pending `Participant`.
3. Perform final state/code/block/capacity checks transactionally.
4. Update admission only for a still-pending participant.
5. After admission commits, issue a short-lived, narrowly scoped SFU credential only after rechecking participant admission, classroom state, and broadcast state. The credential is not persisted as a `MediaGrant` row.

### Disconnecting and reconnecting

1. Update only participant `connectionState` on temporary disconnect.
2. Keep admission and block states unchanged.
3. On reconnect, read class state and participant admission/block state.
4. Reject reconnect for ended, removed, or blocked participants.
5. Issue or renew short-lived SFU credentials only for valid admitted participants while classroom and broadcast state permit access. A separate `ParticipantSession` table is deferred; participant state remains authoritative.

### Remove or block a participant

1. Create and authorize a `ClassOperation`.
2. Update participant admission to removed or blocked.
3. Use the persisted participant state for every subsequent admission and credential check.
4. Immediately request revocation of the participant's active SFU access and verify the result; record progress and outcome in `ClassOperation`.
5. On failure or an unknown response, keep cleanup unresolved and recoverable, retry safely, and do not claim SFU access was revoked. Short-lived credentials are a backstop, not a substitute for revocation.

### Start and stop broadcasting

1. Read `ClassroomSession` and authorize its owning teacher.
2. Create a `BroadcastSession` for a new broadcast lifecycle; ensure no other broadcast is active for this classroom.
3. Create a `ClassOperation` for a mutation that needs durable recovery.
4. Mutate the SFU and verify the outcome; update `BroadcastSession` state and operation result.
5. Admission remains unchanged. Media authorization remains separate and uses backend-issued short-lived SFU credentials, not persistent grant records.

### Pause and resume broadcasting

1. Read the owning teacher, open classroom, and current `BroadcastSession`.
2. Create and bind a `ClassOperation` to that broadcast.
3. Apply pause/resume to the SFU or presentation control.
4. Update the broadcast state only after the result is observed.
5. Pausing/resuming does not change participant admission or the classroom lifecycle.

### End a classroom

1. Authorize the owning teacher.
2. Create a class operation and move class to `Ending`.
3. Reject joins and publishing; prevent further media credential issuance or renewal and immediately revoke active SFU access.
4. Verify SFU revocation and record each broadcast/media closure outcome in the relevant `BroadcastSession` and `ClassOperation`; unresolved results keep closure status truthful.
5. Trigger or continue any associated policy restoration.
6. End the class only after required application/media closure is verified. Read restoration outcome from related `PolicyLease` records; the class may be ended while restoration remains pending or unresolved.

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

1. Read incomplete `PolicyOperation` and `ClassOperation` records.
2. Check class/publication/scope/participant/lease state before replay.
3. Resume only unfinished operations; do not repeat already-completed external actions.
4. Return completed results for repeated operation identities.
5. Keep unresolved operations visible and retry safely. Detailed `ClassOperationStep` records are deferred.
6. Audit the recovery actor and outcome. Use structured application logs for transient diagnostic detail.

### Administrator scope authorization

1. Authenticate the administrator.
2. Check role and active grant for the target scope.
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

### Broadcast lifecycle

`Starting → Broadcasting ↔ Paused → Stopping → Stopped/Failed/Unresolved`

Broadcast state, SFU references, and any publication revision belong to `BroadcastSession`, not `ClassroomSession`. A classroom may have multiple broadcast records over time but at most one active broadcast. Pause/stop does not close the classroom or revoke admission.

**Screen/audio decision:** The current model keeps one current classroom publication and does not imply separate screen and audio publication records. Whether screen and audio are coupled or independently controlled remains unresolved. If independent control is later approved, the model may need separate track/purpose fields or another proposed entity; no such entity is included now.

### Participant admission

`Pending → Admitted` or `Rejected`

Admitted participants may become `Removed` or `Blocked`.

### Participant connectivity

`Connected ↔ Disconnected`, independent of admission.

### Policy lease lifecycle

`Applying → Verified/Degraded/Restoring → Restored/Unresolved`

`Applying`, `Verified`, `Degraded`, `Restoring`, and `Unresolved` keep the scope occupied. `Restored` releases the scope after restoration is verified. `Unresolved` remains active until an approved reconciliation determines that owned changes no longer exist or are safely recoverable.

An expired lease follows restoration work; expiry does not imply `Restored`. A scope cannot be normally deactivated while any lease remains unresolved or owns temporary changes. Emergency deactivation is a separately approved recovery path and must preserve unresolved evidence.

### Account, role, profile, and scope lifecycle

- `User`: `ACTIVE → DISABLED`; disabled accounts cannot authenticate or authorize actions. Preserve their identity and classroom ownership.
- `Role`: `ACTIVE → INACTIVE`; inactive roles cannot be assigned. Revoke active assignments where applicable and preserve every assignment row.
- `PolicyProfile`: `ACTIVE → INACTIVE`; inactive profiles cannot be selected by new classrooms. Existing leases can finish and restore.
- `EnforcementScope`: `ACTIVE → INACTIVE` only after verified restoration and no unresolved lease owns changes. Emergency deactivation requires approved recovery and must not strand work.

### Policy operation lifecycle

`Requested → Adapter accepted → Observed → Verified/Failed/Unresolved`

An adapter response may complete only one stage.

### Class operation lifecycle

`Requested → In progress → Verified/Completed/Failed/Unresolved`

`ClassOperation` is included in the confirmed MVP logical model. These state names are logical proposals; exact persisted fields remain subject to essential-field and constraint finalization.

## 9. Security and Privacy Considerations

### Five authorization checks

1. **Authentication — who is making the request?** Resolve the principal from trusted server-side credentials. `AuthSession` is the confirmed logical staff-session entity; no authentication is implemented.
2. **Role authorization — what action category may they perform?** Check roles through `UserRole`; do not accept a client-supplied role. Role policy may remain in application code.
3. **Resource authorization — which classroom may they access?** For teacher actions, require `ClassroomSession.teacherId` to match the authenticated user. Never accept `teacherId` from the client as authority.
4. **Scope authorization — which network scope may they administer?** Require an active `UserScopeGrant` for the exact `EnforcementScope`; NET role alone is insufficient.
5. **Lifecycle authorization — is the action valid now?** Check classroom, participant, broadcast, and policy-lease state before every mutation or SFU credential renewal.

These are backend rules, not one database field per check. Relationships support role, ownership, and scope checks; current lifecycle fields support state checks; the backend enforces the action policy. Frontend UI restrictions are not authorization.

- A valid join code is neither admission nor media authorization.
- Students may receive only narrowly scoped subscription credentials, never publishing authority.
- Removal/block prevents future admission and credential renewal, immediately requests SFU access revocation, and verifies the result. Short-lived credentials add a safety limit but do not replace revocation.
- Ending a classroom prevents new admission and media access and immediately revokes active SFU access; a failure remains recoverable and is not reported as success. Media revocation is tracked separately from policy restoration.
- Audit consequential grants, revocations, denials, and policy outcomes without storing secrets.

### Data protection

- Passwords use protected authentication storage; the database does not store plaintext credentials.
- Join codes are stored as protected verification values. A code expires at `joinCodeExpiresAt` or when the classroom ends, whichever is first, and stops working at once when it is replaced (D29).
- Student identity remains classroom-specific and minimal.
- Scope grants are separate from general administrator roles.
- Fixed system/service identities are used for background operations and clearly distinguished from users.
- The database stores secret references, not secret values, unless an approved secure reference mechanism requires otherwise.
- Policy snapshot/owned-change records must protect prior network configuration and be subject to operational access controls.
- Audit events exclude browsing history and unnecessary participant personal data.
- Live media and short-lived SFU credentials remain outside relational persistence. `BroadcastSession` stores broadcast-period metadata; persistent media-grant records are deferred.
- Retention durations are configurable by data category, not fixed here; ended/revoked records are not immediately purged, and legal holds prevent archival/deletion.

## 10. Unresolved Decisions

### Retention and deletion details

The configurable, category-specific retention direction and lifecycle-preservation rules are confirmed. The following implementation/policy details remain unresolved:

- Duration, retention start event, owner, and access rules for each retention category.
- Legal-hold authority and release procedure; school-specific retention requirements.
- Whether final cleanup is archival, deletion, anonymization, or a combination by category.
- Archive location, purge authorization/evidence, and audit treatment during an approved privacy purge.
- Whether/when participant identifiers may be minimized or anonymized while preserving required class, operation, and audit evidence.
- Token-hash retention window aligned with expiry and reuse detection.
- Retention of policy baselines and owned-change snapshots after restoration.
- Optional feature scope for schedules, materials, group policies, participation history, and session history.

No duration is assumed. The database design adds no generic retention-management entity.

### Other unresolved decisions

- Pending-request timeout.
- Student session identity/reference strength.
- Classroom class-start versus class-create semantics.
- Pause semantics and supported capture/browser combinations.
- SFU integration details for immediate revocation, verification evidence, safe retries, and recovery after an unknown response.
- Recovery retry ceilings and missed-schedule behavior.
- Exact role codes for MVP and the conflict between the PDF's SYS/TCH/NET baseline and the requirements draft's STU role.
- Exact `AuthSession` / `AuthSessionToken` fields, hash-history retention and concurrent refresh implementation; exact `UserScopeGrant` fields and physical constraints.
- Whether the fixed policy version belongs in immutable `PolicyVersion` records or follows the PDF's profile version number; the current recommendation retains separate immutable `PolicyVersion`.
- External-drift representation and restoration-verification evidence by the selected adapter; JSONB lease snapshot storage is confirmed.
- Database-specific enforcement of one-active-lease exclusivity.
- Whether proposed physical types/indexes/transactions match PostgreSQL/Prisma.
- Physical FK `ON DELETE` actions and any narrowly approved purge-time exception; the logical recommendation is `RESTRICT` for retained relationships and no history cascades.
- The exact reconnect identity mechanism needed to match a removed/blocked participant after browser state is cleared.

## 11. Requirements Traceability

| Entity/relationship                                      | Requirements/workflows                                                                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User` / `Role` / `UserRole`                             | Proposed roles and account administration; D01/D14 remain open except the confirmed many-to-many data relationship                                                     |
| Account status and auth-session revocation               | Staff account disablement blocks login/actions and revokes active sessions/tokens while preserving ownership/history                                                   |
| `UserRole` assignment history                            | Actor and timestamp for assignment/revocation; revoked assignments do not authorize; reassignment creates a new row                                                    |
| `AuthSession` / `AuthSessionToken`                       | Persisted refresh sessions and hash-only token-generation history; rotation/reuse behavior confirmed, physical token fields and concurrency implementation remain open |
| `ClassroomSession.teacherId`                             | T01, T08, F04, UC01; ownership and cross-class denial                                                                                                                  |
| `Participant` admission/connection state                 | S01–S02, S06, T05–T06, F05/F08/F12, UC02/UC04/UC07                                                                                                                     |
| `BroadcastSession` / SFU credentials                     | T02–T04, S03–S05, F06/F07, UC03; publish/subscribe authorization is separate from admission                                                                            |
| Role + `ClassroomSession.teacherId`                      | BR01, BR02; server identity, role, owner, and current-state checks                                                                                                     |
| `UserScopeGrant` / `EnforcementScope`                    | NAC16–NAC18, CN10/OR12, F10, UC06; exact scope access, independent of NET role                                                                                         |
| `PolicyProfile` / `PolicyVersion`                        | NAC02–NAC04, NAC07–NAC08, F09, UC05                                                                                                                                    |
| `PolicyLease` / `PolicyOperation`                        | NAC01, NAC05–NAC13, F10/F13/F14, UC06/UC08/UC09                                                                                                                        |
| `ClassOperation`                                         | T02/T06, F07/F08/F13, BR06–BR08/BR11; durable classroom/media operation progress                                                                                       |
| `AuditEvent`                                             | NAC11, BR14, F10/F13/F14/F15; historical actor/action/outcome, not operation progress                                                                                  |
| Lifecycle states and retention categories                | Preserve ended, removed, blocked, disabled, inactive, and unresolved records; category durations remain unset                                                          |
| Class, broadcast, media-credential, and policy lifecycle | BR03–BR12, F05–F15; block/removal/end media-access handling and independent restoration outcome                                                                        |
| Attendance entities (D32)                                | MVP-D04–MVP-D06; UI09, UI20–UI23                                                                                                                                       |

## 12. Change Summary

### Existing and unchanged

- `ClassroomSession`
- `Participant`
- `PolicyProfile`
- `PolicyVersion`
- `EnforcementScope`
- `PolicyLease`
- `PolicyOperation`
- `AuditEvent`
- Existing core entity relationships.

### Confirmed logical relationship and additions

- `User`, `Role`, and `UserRole`: separate entities with confirmed many-to-many relationship.
- Account disablement, role-assignment revocation/reassignment history, and role deactivation preserve records rather than physically deleting them.
- `ClassroomSession` and `Participant` end/remove/block through lifecycle state; participant changes trigger immediate verified SFU revocation.
- `EnforcementScope` and `PolicyProfile` deactivate rather than delete; policy versions remain immutable and leases/restoration evidence remain retained.
- Configurable retention by category, legal holds, and controlled archive/deletion are confirmed in principle; no durations or retention entity are selected.
- `ClassOperation`: included in the confirmed MVP logical model.
- `BroadcastSession`: retained as the accepted separate entity recording each broadcasting period within a classroom.
- Persistent `MediaGrant` records: deferred; the backend issues short-lived SFU credentials after admission, classroom-state, and broadcast-state checks.

### Evaluated alternatives and exclusions

- `AdmissionRequest`: not recommended separately for MVP; admission state is on `Participant` unless request history is required.
- `ParticipantSession`: deferred unless per-device or independently revocable guest sessions are required.
- `ClassOperationStep`: deferred.
- `DiagnosticEvent`: recommended defer; use structured logs and monitoring.
- `SystemSetting`: first deferred, then added by D33.
- Attendance and expected-roster entities: first excluded, then added by D32.

### Unresolved design details

- Authentication account fields, role codes, scope-grant fields, physical refresh-token history, and SFU verification evidence.
- Exact per-category retention durations, triggers, legal-hold authority, archival/purge mechanics, and privacy handling.
- Participant identity and whether admission/session history needs separate entities.
- Policy snapshot/version representation and physical constraints.
- Exact PostgreSQL FK actions; the no-cascade/RESTRICT posture is the logical recommendation pending physical design.

These are logical proposals, not Prisma models, migrations, or claims of implemented authentication/authorization.
