# ClassroomCast database design

**Version:** 0.3
**Updated:** 4 December 2026
**Status:** Maintained logical design; proposals and unresolved decisions are identified below. The 16-entity physical schema is implemented as a Prisma schema and initial migration (D28); application workflows that use it are not implemented.

## Purpose and scope

This is the maintained entry point and the only canonical database documentation location. The detailed design distinguishes confirmed logical decisions, proposed MVP design, and unresolved questions. Inclusion here does not mean that an entity is implemented or that every proposal is approved.

The confirmed MVP logical inventory contains **16 entities**:

The later approved single-target AdGuard amendments add `PolicyTargetOwnership`,
`PolicyRecoveryAttempt`, and `PolicyRecoveryFinding` to that original inventory.
The Phase 4A preflight adds `PolicyRecoveryInspectionSnapshot` and
`PolicyRecoveryExecutionPlan` for revision-bound inspection evidence and plans.
The recovery persistence migrations are present in the repository; whether
they have been deployed depends on the target database. The API recovery
workflow uses these tables. See the [decision log](../project-management/decision-log.md)
and [operator recovery design](../development/adguard-operator-recovery.md).

| Domain                      | Entities                                                                                                 |  Count |
| --------------------------- | -------------------------------------------------------------------------------------------------------- | -----: |
| Identity and authentication | `User`, `Role`, `UserRole`, `AuthSession`, `AuthSessionToken`                                            |      5 |
| Classroom and media         | `ClassroomSession`, `Participant`, `BroadcastSession`                                                    |      3 |
| Network policy              | `PolicyProfile`, `PolicyVersion`, `EnforcementScope`, `UserScopeGrant`, `PolicyLease`, `PolicyOperation` |      6 |
| Operations and audit        | `ClassOperation`, `AuditEvent`                                                                           |      2 |
| **Total**                   |                                                                                                          | **16** |

`ClassOperation` is grouped under operations rather than network policy because it tracks classroom/media/participant work; `PolicyOperation` is specifically for network policy.

Live media remains in the SFU. Application credentials and network secrets remain outside ordinary database records or are stored only as protected references.

The repository scaffolding declares PostgreSQL and Prisma, but the canonical entity and relationship documentation remains a logical model. The linked PostgreSQL physical design was approved on 6 December 2026 (D28). [`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma) and the initial migration `20261206090000_init_mvp_schema` implement all 16 tables, with the confirmed checks, partial unique indexes, same-classroom composite FKs and `RESTRICT` foreign keys. Constraints that depend on unresolved decisions are deliberately absent and marked `TODO(Dxx)` in the schema (see D28). [`apps/api/prisma/tests/constraints.test.sql`](../../apps/api/prisma/tests/constraints.test.sql) verifies the implemented constraints (`pnpm db:test`).

## Read the design in this order

1. This entry point — database scope, status, and authority.
2. **[Detailed database design](detailed-database-design.md)** — canonical detailed entities, attributes, relationships, workflows, state, integrity, security, and traceability.
3. **[Database ERD](database-erd.md)** — conceptual and logical Mermaid diagrams.
4. **[Historical database design review](database-design-review.md)** — retained rationale and earlier findings only.
5. **[PostgreSQL physical design proposal](postgresql-physical-design.md)** — candidate PostgreSQL types, constraints, foreign-key actions, indexes, JSONB strategy, and Prisma compatibility; proposed for owner review, not approved or implemented.
6. **[MVP database readiness review](mvp-database-readiness-review.md)** — implementation-readiness gaps and recommendations; not an approved physical schema.
7. **[CR-01: roster and attendance change request](cr-01-roster-and-attendance.md)** — what the V1.0 UI needs beyond the 16 entities; items 1–5 approved as D32 and item 6 as D30, items 7–8 not approved.
8. **[CR-02: admission requests, participant sessions and media grants](cr-02-admission-requests-and-participant-sessions.md)** — three tables built for T13.36, T13.38 and T13.75 at the team member's instruction; implemented, not approved, conflicts with D25.
9. **[What the database records when a student joins](student-join-records.md)** — the `participants` row written at each step of joining, what is not recorded, and the open decisions that affect it.

The [detailed design](detailed-database-design.md) is authoritative for entity and relationship definitions; the [ERD](database-erd.md) is the diagram reference. The PostgreSQL physical design is a proposal that maps the logical baseline but does not approve or implement PostgreSQL/Prisma choices. The readiness review is an audit/recommendation, not an approved physical schema. These are maintained design documents, not implementation evidence. The historical review is context only and must not be used as a competing specification.

## Model status

`User` and `Role` relate many-to-many through `UserRole`; `User` and `EnforcementScope` relate many-to-many through `UserScopeGrant`. The approved field dispositions and essential constraints are in the [detailed design](detailed-database-design.md#31-essential-logical-field-contract). This does not claim authentication, role assignment, or authorization is implemented, nor approve dynamic role creation.

The 16 entities above form the MVP inventory. The detailed design identifies the decision status of each and separately records candidates outside that inventory.

`AdmissionRequest` and `ParticipantSession` are not needed in the current MVP model because `Participant` stores admission/membership state and the MVP does not require independent per-device student sessions. Persistent `MediaGrant` is not needed: the backend issues short-lived SFU credentials after authorization checks. `MediaRevocation` is not needed because `ClassOperation` tracks revocation work and results. Expected roster and attendance entities were added later by D32, and `SystemSetting` by D33. `DiagnosticEvent` is recommended to be deferred absent concrete database-persistence requirements. Learning-management and school-management entities listed in the detailed design remain future proposals, not approved MVP scope.

`UserRole` retains grant/revocation history and uses a UUID primary key, allowing later reassignment without erasing history. `UserScopeGrant` similarly retains revoked history. At most one active record per user/role or user/scope pair is the logical rule; exact index/check implementation is deferred. Disabling/deactivating, ending, removing, blocking, and revoking change lifecycle state; they are not physical deletion.

The detailed design's essential field matrix is authoritative. In particular, access JWTs and raw refresh tokens are not stored; refresh-token hashes exist only in `AuthSessionToken`; classroom and broadcast state are separate; participant identity remains classroom-scoped; and redundant status, creator, publisher, and latest-operation fields are not added without a requirement.

## Approved logical relationships

| Parent             | Child              | Cardinality                                           | Child-side foreign key                                                          | Parent without children                                               | Historical preservation                                        |
| ------------------ | ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------- |
| `User`             | `AuthSession`      | `1:N` — `User (1) -> AuthSession (0..N)`              | Required `AuthSession.userId`                                                   | Allowed                                                               | Sessions and revocation history are retained                   |
| `AuthSession`      | `AuthSessionToken` | `1:N` — `AuthSession (1) -> AuthSessionToken (0..N)`  | Required `AuthSessionToken.authSessionId`                                       | Allowed before or in exceptional token history states                 | Token generations remain for expiry/reuse detection            |
| `User`             | `UserRole`         | `1:N` recipient; separate assigner/revoker references | Required `UserRole.userId`; `assignedBy` required; `revokedBy` conditional      | Allowed                                                               | Assignment and revocation history is retained                  |
| `Role`             | `UserRole`         | `1:N`                                                 | Required `UserRole.roleId`                                                      | Allowed                                                               | Assignment history is retained                                 |
| `User`             | `UserScopeGrant`   | `1:N` recipient; separate grantor/revoker references  | Required `UserScopeGrant.userId`; recommended `grantedBy`; optional `revokedBy` | Allowed                                                               | Grant and revocation history is retained                       |
| `EnforcementScope` | `UserScopeGrant`   | `1:N`                                                 | Required `UserScopeGrant.scopeId`                                               | Allowed                                                               | Grant history is retained                                      |
| `User`             | `ClassroomSession` | `1:N` — exactly one owner                             | Required `ClassroomSession.teacherId`                                           | Allowed                                                               | Classroom ownership and history are retained                   |
| `EnforcementScope` | `ClassroomSession` | `1:N` — at most one active classroom per scope (D30)  | Required `ClassroomSession.scopeId`                                             | Allowed                                                               | Ended classrooms stay linked to their scope                    |
| `PolicyProfile`    | `ClassroomSession` | `1:N` — optional on the classroom (D30)               | Optional `ClassroomSession.policyProfileId`                                     | Allowed                                                               | The chosen profile is retained                                 |
| `ClassroomSession` | `Participant`      | `1:N`                                                 | Required `Participant.classroomSessionId`                                       | Allowed                                                               | Participant lifecycle history is retained                      |
| `ClassroomSession` | `BroadcastSession` | `1:N`                                                 | Required `BroadcastSession.classroomSessionId`                                  | Allowed                                                               | Broadcasting periods are retained                              |
| `PolicyProfile`    | `PolicyVersion`    | `1:N`                                                 | Required `PolicyVersion.profileId`                                              | Allowed by logical relationship, subject to profile creation workflow | Immutable versions are retained                                |
| `ClassroomSession` | `PolicyLease`      | `1:N`                                                 | Required `PolicyLease.classroomSessionId`                                       | Allowed                                                               | Historical and unresolved leases are retained                  |
| `EnforcementScope` | `PolicyLease`      | `1:N`                                                 | Required `PolicyLease.scopeId`                                                  | Allowed                                                               | Historical and unresolved leases are retained                  |
| `PolicyVersion`    | `PolicyLease`      | `1:N`                                                 | Required `PolicyLease.policyVersionId`                                          | Allowed; versions may predate use                                     | Selected versions remain referenced                            |
| `PolicyLease`      | `PolicyOperation`  | `1:N`                                                 | Required `PolicyOperation.policyLeaseId`                                        | Allowed before the first operation or when only planning has occurred | Operation and recovery history is retained                     |
| `ClassroomSession` | `ClassOperation`   | `1:N`                                                 | Required `ClassOperation.classroomSessionId`                                    | Allowed                                                               | Operation progress/result and revocation evidence are retained |
| `User`             | `AuditEvent`       | `1:N`, actor reference optional                       | Optional conditional `AuditEvent.actorUserId` for `actorKind = USER`            | Allowed                                                               | Audit events are append-only and retained                      |

`UserRole` and `UserScopeGrant` are junction entities implementing many-to-many relationships. There is no direct `User -> Participant` relationship: participant identity belongs to a classroom membership. `ClassOperation` is classroom-owned and may target one participant or one broadcast, or no target for a classroom-wide operation. Audit actors are typed because system and service events do not identify a `User`.

## Design principles

- Classroom lifecycle, publication lifecycle, participant admission, connection state, policy restoration, and audit history are separate dimensions.
- Authentication, role authorization, classroom ownership, network-scope authorization, and lifecycle checks are distinct backend responsibilities.
- A `User` role does not grant access to every classroom or enforcement scope.
- A broadcast stopping or pausing does not end the classroom or revoke admitted participants.
- A classroom can end while network policy restoration remains pending.
- A participant remains admitted while temporarily disconnected.
- Blocking is scoped to the current classroom and remains effective through disconnect/reconnect.
- Policy profiles are reusable containers; policy versions are immutable.
- `PolicyLease` owns the overall temporary-policy/restoration lifecycle.
- `PolicyOperation` owns individual actions and attempts; it also records requested, accepted, observed, and verified stages.
- `AuditEvent` records history and is never used as a recovery work queue.
- Adapter acceptance is not enforcement verification.
- Student identity and retention data must remain minimal.
- Retention is configurable by category; no durations are selected. Ended/revoked/deactivated rows are retained, unresolved policy work cannot be discarded, and legal holds prevent deletion.
- `AuditEvent` records who did what; `ClassOperation` tracks classroom-operation progress; `PolicyOperation` tracks network-policy work. They are not interchangeable.
- `ClassOperationStep` is deferred, and operational diagnostics belong in structured application logs/monitoring rather than an MVP database entity.
- Ordinary parent deletion must not cascade into history. The detailed design recommends `RESTRICT` for retained relationships; exact physical FK actions remain to be implemented and reviewed.

## Important unresolved decisions

- Exact participant identity mechanism for browser refresh and reconnect, especially after browser storage is cleared.
- Authentication mechanism details, staff account provisioning, token lifetimes, cookie strategy, and concurrency implementation. Username/email login, unique identifiers, UUID keys, refresh rotation, hash-only token history, reuse detection, and safe handling of simultaneous legitimate refreshes are confirmed.
- Which predefined role codes are in the MVP; the PDF proposes SYS/TCH/NET, while requirements also describe STU.
- Participant reconnect identity after browser storage is cleared, which affects how blocked membership is matched.
- Provider-specific SFU revocation verification/correlation and safe retry evidence for `ClassOperation`.
- Canonical uniqueness identity for `EnforcementScope` selectors.
- Whether the predefined role catalog includes `STU`; role codes remain unapproved.
- Which policy rule wins, and how subdomains match (D07). Where rules are stored is settled by D34.
- SFU integration evidence and safe-retry behavior for confirmed immediate revocation when a participant is removed/blocked or a classroom ends.
- Lease-state transitions and physical active-lease predicate must reflect the rule that restoration is verified before releasing a scope.
- Whether screen and audio publishing are controlled together or independently; the baseline remains one current classroom publication.
- External-drift representation and exact restoration verification evidence; JSONB is confirmed for lease baseline and owned-change snapshots.
- Retry and expiry limits.
- Per-category retention durations, start events, access rules, legal-hold authority, anonymization, archive/purge controls, and snapshot retention remain unresolved; the configurable category-based approach is confirmed.
- Exact PostgreSQL FK actions and controlled purge-time handling remain implementation decisions; no cascading deletion of historical evidence is recommended.
- Physical constraints, types, indexes, transactions, and migrations, including idempotency keys scoped to their owning resource (the recommended logical scope).

### Entity inventory decisions

- **Included (16):** the inventory table above.
- **Not needed in MVP:** `AdmissionRequest`, `ParticipantSession`, `MediaGrant`, and `MediaRevocation`; existing participant state, short-lived SFU credentials, and `ClassOperation` cover the current responsibilities.
- **Added by D32 (26 December 2026):** `ExpectedRosterEntry` and `AttendanceRecord`, outside the original 16.
- **Added by D33 (27 December 2026):** `SystemSetting`, one row with the defaults for new classes.
- **Recommended defer:** `DiagnosticEvent` unless queryable application-database diagnostics become a concrete requirement. Use application/infrastructure logs initially.
- **Future proposals, not approved MVP entities:** `Exam`, `ExamQuestion`, `ExamAttempt`, `ExamAnswer`, `ExamResult`, `Quiz`, `Poll`, `Question`, `StudentGroup`, `Enrollment`, and other learning-/school-management entities.

## Authority and change rule

The detailed design is canonical for entity definitions and status. The ERD is canonical for diagram presentation. The historical review and the supplied comparison PDF are context only; neither overrides the maintained design or establishes implementation.

The comparison PDF is an external proposal, not repository documentation, and `ClassroomCast_Data_Design_and_Future_Comparison.pdf` was not found in the repository during this review. Its proposed entities do not become MVP requirements by appearing in prior notes. Expected rosters and attendance were added separately by D32. Nothing in this documentation claims that authentication or authorization is implemented.


### Scoped restriction profiles (T16.63)

`policy_profile_scopes` assigns profiles to network scopes. `policy_version_approvals` records approval for a specific version and assigned scope. Effective policy uses the highest approved version for that scope. Existing leases remain pinned to their stored version.

The migration leaves existing profiles unassigned. A database maintainer must provision the agreed profile and scope pairs in `policy_profile_scopes` before a NET user with a scope grant can approve a version. Classroom or lease history does not create assignments or approvals.
