# CR-02: Admission requests, participant sessions and media grants

**Version:** 0.1 · **Prepared:** 11 December 2026 · **Status:** Implemented at the team member's instruction (tasks T13.36, T13.38 and T13.75); **not approved**. It conflicts with D25, which leaves separate admission requests, participant sessions and persistent media grants out of the 16-entity MVP.

## Why

The development roadmap assigns three tables to Sprint 01:

- **T13.36 — Create admission_requests table:** a table of participant information for each request to join a class.
- **T13.38 — Create participant_sessions table:** information about the sessions of admitted students.
- **T13.75 — Create media_grants table:** permissions or grants for accessing classroom media.

D25 and the [detailed database design](detailed-database-design.md) say none is needed in the MVP: `Participant` carries admission state, participant state stays authoritative for access, and the backend issues short-lived LiveKit credentials instead of storing grants (`MediaGrant` is "deferred"). The roadmap tasks were written before D25. The team member responsible asked for all three tables to be built anyway on 11 December 2026. This document records what was built, so the database owner can approve, change or remove it.

## What was built

Migration `20261211035407_add_admission_requests_and_participant_sessions` creates the first two tables and `20261211035800_add_media_grants` the third. All follow the approved physical conventions of D28: UUID keys from Prisma, `timestamptz(6)`, `RESTRICT` on every foreign key, same-classroom composite foreign keys to `participants` and `broadcast_sessions` (as `class_operations` uses), and no `CHECK` on a state vocabulary that is still open.

### `admission_requests` (`AdmissionRequest`)

One row per join request: what the student gave and the decision on it.

| Field                      | Type           | Rule                                                                                     |
| -------------------------- | -------------- | ---------------------------------------------------------------------------------------- |
| `id`                       | `uuid`         | Primary key                                                                              |
| `classroom_session_id`     | `uuid`         | Required; FK `classroom_sessions`                                                        |
| `participant_id`           | `uuid`         | Required; FK (`classroom_session_id`, `participant_id`) → `participants`, same classroom |
| `display_name`             | `varchar(200)` | Required; not blank                                                                      |
| `request_state`            | `text`         | Required; no `CHECK` until D02 settles the vocabulary                                    |
| `requested_at`             | `timestamptz`  | Required                                                                                 |
| `decided_at`               | `timestamptz`  | Optional; required when `decided_by` is set                                              |
| `decided_by`               | `uuid`         | Optional; FK `users`; the teacher who decided, `NULL` for automatic admission            |
| `created_at`, `updated_at` | `timestamptz`  | Required                                                                                 |

Indexes: (`classroom_session_id`, `request_state`, `requested_at`) for the teacher's waiting list, and (`participant_id`, `requested_at`).

### `participant_sessions` (`ParticipantSession`)

One row per session of an admitted student, from connect to end.

| Field                      | Type          | Rule                                                                                     |
| -------------------------- | ------------- | ---------------------------------------------------------------------------------------- |
| `id`                       | `uuid`        | Primary key                                                                              |
| `classroom_session_id`     | `uuid`        | Required; FK `classroom_sessions`                                                        |
| `participant_id`           | `uuid`        | Required; FK (`classroom_session_id`, `participant_id`) → `participants`, same classroom |
| `started_at`               | `timestamptz` | Required                                                                                 |
| `last_seen_at`             | `timestamptz` | Optional                                                                                 |
| `ended_at`                 | `timestamptz` | Optional; `NULL` while open; not before `started_at`                                     |
| `created_at`, `updated_at` | `timestamptz` | Required                                                                                 |

Indexes: (`participant_id`, `started_at`) and (`classroom_session_id`, `ended_at`) for open sessions.

### `media_grants` (`MediaGrant`)

One row per media permission given for one broadcast: a student's subscribe grant, or a teacher's publish or preview grant. It records that a credential was issued; the signed LiveKit token itself is never stored.

| Field                      | Type          | Rule                                                                                                 |
| -------------------------- | ------------- | ---------------------------------------------------------------------------------------------------- |
| `id`                       | `uuid`        | Primary key                                                                                          |
| `classroom_session_id`     | `uuid`        | Required; FK `classroom_sessions`                                                                    |
| `broadcast_session_id`     | `uuid`        | Required; FK (`classroom_session_id`, `broadcast_session_id`) → `broadcast_sessions`, same classroom |
| `participant_id`           | `uuid`        | The student grantee; FK (`classroom_session_id`, `participant_id`) → `participants`, same classroom  |
| `teacher_id`               | `uuid`        | The teacher grantee; FK `users`                                                                      |
| `permission`               | `text`        | `PUBLISH` or `SUBSCRIBE`; a student only ever `SUBSCRIBE`                                            |
| `sfu_identity`             | `text`        | Required, not blank; the LiveKit identity, such as `student:<participant id>`                        |
| `issued_at`                | `timestamptz` | Required                                                                                             |
| `expires_at`               | `timestamptz` | Required; after `issued_at`                                                                          |
| `revoked_at`               | `timestamptz` | Optional; not before `issued_at`                                                                     |
| `created_at`, `updated_at` | `timestamptz` | Required                                                                                             |

Exactly one of `participant_id` and `teacher_id` is set. Indexes: (`classroom_session_id`, `revoked_at`, `expires_at`) for a class's active grants, (`participant_id`, `issued_at`) and (`teacher_id`, `issued_at`).

## Deliberately left out

- **No credential or token** in `participant_sessions`. How a student session is identified waits on D03, and raw credentials are never stored.
- **No one-open-session rule.** Whether a student may hold several open sessions (two tabs or devices) waits on D03.
- **No request-state `CHECK`.** Cancelled or timed-out requests wait on D02.
- **No unverified student ID** (`claimedStudentId`) and no decision pointer, as D27 excludes both.
- **"Admitted only" is not enforced by the database** for `participant_sessions` and student grants. A `CHECK` cannot read `participants`; the code that writes them must check it. The same goes for a teacher grant's class ownership.
- **No signed token** in `media_grants`. The detailed design forbids storing raw signed credentials.
- **Setting `revoked_at` is not revocation.** LiveKit access still has to be revoked at the SFU and the result verified, tracked by `ClassOperation`.

## Effect on the application

None yet. `Participant` keeps the current admission and connection state, and no service writes these tables. Writing them would duplicate state that `Participant` already holds, so the admission flow (T13.42–T13.45) and the student stream service would need to keep both in step. The media token service would record a grant each time it issues a token, and closure and removal would set `revoked_at` once the SFU confirms. That work is not started and needs this change approved first.

## Tests

`apps/api/prisma/tests/constraints.test.sql` (`pnpm db:test`) checks the same-classroom foreign keys, the not-blank name, the decision pair, the decider foreign key, the session time order, and that a participant with requests or sessions cannot be deleted. For grants it checks the single grantee, the permission values, subscribe-only students, the same-classroom broadcast and student, the teacher foreign key, the identity, the expiry and revocation times, and that a broadcast with grants cannot be deleted.

## Decision needed

The database owner should choose one:

1. **Approve** the tables, record the decision in the [decision log](../project-management/decision-log.md), update the detailed design and ERD, and plan which code writes them.
2. **Change** the fields, then follow option 1.
3. **Reject** some or all, and remove them with a migration that drops those tables.
