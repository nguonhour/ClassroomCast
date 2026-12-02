# ClassroomCast database design

**Version:** 0.2
**Prepared:** 27 November 2026
**Status:** Proposed conceptual and logical design; not implemented or teacher-approved.

## Purpose and scope

This is the maintained entry point and the only canonical database documentation location. The documents below describe a proposed conceptual/logical design; maintenance in this folder does not mean the design is approved or implemented.

The design covers:

- Classroom and participant lifecycle.
- Screen and audio publication metadata.
- Network policy profiles, versions, scopes, leases, and operations.
- Durable classroom/media recovery operations.
- Scoped administrator authorization.
- Security and audit attribution.

Live media remains in the SFU. Application credentials and network secrets remain outside ordinary database records or are stored only as protected references. No database engine or ORM is selected.

## Read the design in this order

1. This entry point — database scope, status, and authority.
2. **[Detailed database design](detailed-database-design.md)** — canonical detailed entities, attributes, relationships, workflows, state, integrity, security, and traceability.
3. **[Database ERD](database-erd.md)** — conceptual and logical Mermaid diagrams.
4. **[Historical database design review](database-design-review.md)** — retained rationale and earlier findings only.

The [detailed design](detailed-database-design.md) is authoritative for entity and relationship definitions; the [ERD](database-erd.md) is the diagram reference. These are maintained design documents, not approval or implementation evidence. The historical review is context only and must not be used as a competing specification.

## Existing entity model

The existing entities remain the foundation:

| Entity | Responsibility |
|---|---|
| `User` | Authenticated human actor and resource owner. |
| `ClassroomSession` | Classroom lifecycle, join information, owner, SFU room reference, and publication metadata. |
| `Participant` | Classroom-specific admission, connection, block, and minimal identity state. |
| `PolicyProfile` | Reusable container for policy versions. |
| `PolicyVersion` | Immutable policy configuration version. |
| `EnforcementScope` | Authorized adapter/network target and supported capability context. |
| `PolicyLease` | Overall temporary policy relationship, baseline/ownership information, and lease lifecycle. |
| `PolicyOperation` | Individual apply, verify, restore, expiry, retry, and verification actions. |
| `AuditEvent` | Historical actor/action/resource/outcome record, not a task queue. |

## Proposed extensions

Six additions are proposed and remain unapproved:

- `Role` — fixed list of application roles (SYS, TCH, NET).
- `UserRole` — record of roles assigned to a user, with grant and revocation history.
- `AuthSession` — server-side staff login session, stored as a token hash and revocable on logout or deactivation.
- `UserScopeGrant` — possible junction record for a many-to-many `User`/`EnforcementScope` relationship.
- `ClassOperation` — possible durable operation journal for restart-safe classroom, media, removal, and blocking work.
- `ClassOperationStep` — possible ordered checkpoints for a proposed class operation.

These proposals must not be mistaken for existing database tables.

## Design principles

- Classroom lifecycle, publication lifecycle, participant admission, connection state, policy restoration, and audit history are separate dimensions.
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
- Finding 6 is unresolved and no retention or deletion periods are assumed.

## Important unresolved decisions

- Exact participant identity mechanism for browser refresh and reconnect, especially after browser storage is cleared.
- Approval of the proposed local sign-in (`User.username`, `User.passwordHash`), password rules, password reset, and account deactivation.
- Whether a profile may exist before its first version.
- The session lifetime and idle timeout for proposed `AuthSession`.
- The final names, fields, and constraints of proposed `Role`, `UserRole`, `AuthSession`, `UserScopeGrant`, `ClassOperation`, and `ClassOperationStep`.
- Whether `Applying`, `Verified`, `Degraded`, `Restoring`, or `Unresolved` policy leases may release a scope; `Restored` is currently the safe proposed release state.
- Whether screen and audio publishing are controlled together or independently; the baseline remains one current classroom publication.
- Policy snapshot/drift representation and exact restoration verification evidence.
- Retry and expiry limits.
- Finding 6: retention, deletion, anonymization, audit retention, participant retention, operation retention, snapshot retention, and optional-feature scope.
- Database engine, ORM, and physical constraints.

## Development schema

`apps/api/prisma/schema.prisma` and its migrations implement a development baseline of the nine existing entities on PostgreSQL, plus the proposed `Role` and `UserRole` (tasks T79/T80), `AuthSession`, and `User.username`/`User.passwordHash` for local sign-in. It follows the detailed design and uses the proposed state names as enums. It does not include the proposed `UserScopeGrant`, `ClassOperation`, or `ClassOperationStep`, and it does not enforce one active lease per scope (D06). This baseline is not design approval; update the schema through a migration when the design changes.

## Authority and change rule

The detailed design is canonical for entities and relationships. The ERD is canonical for diagram presentation. The historical review may explain why decisions were made but cannot override either active document.

No requirement, proposed entity, or proposed attribute in this documentation has been implemented or approved for production.
