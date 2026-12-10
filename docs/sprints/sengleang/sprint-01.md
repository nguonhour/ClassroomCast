# Sprint 01 — Sengleang

Database, REST APIs, admission and attendance

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 31 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

Auth schema, join-code lifecycle and eligibility services present. Implement atomic seat allocation (T13.41) before approval and exchange.

## Authentication database and API

Prerequisite from the roadmap — Repository and database ready.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T12.01 | Create users table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.02 | Create roles table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.03 | Create user_roles table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.04 | Create auth_sessions table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.05 | Seed staff roles | M / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T12.17 | Test session persistence | M / Must | Planned | — |

## Classroom lifecycle

Prerequisite from the roadmap — Auth guards and schema.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.01 | Create network scopes schema | S / Must | Planned | — |
| T13.02 | Create baseline profile schema | S / Must | Planned | — |
| T13.03 | Create classrooms table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.10 | Generate secure join code | M / Must | Implemented | [e10a086](https://github.com/nguonhour/ClassroomCast/commit/e10a086) |
| T13.11 | Implement code expiry | M / Must | Implemented | [e10a086](https://github.com/nguonhour/ClassroomCast/commit/e10a086) |
| T13.12 | Implement code rotation | M / Must | Implemented | [e10a086](https://github.com/nguonhour/ClassroomCast/commit/e10a086) |
| T13.16 | Create audit log schema | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |

## Guest admission service

Prerequisite from the roadmap — Classroom state and code validation.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.36 | Create admission_requests table | S / Must | Planned | — |
| T13.37 | Create participants table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.38 | Create participant_sessions table | S / Must | Planned | — |
| T13.39 | Validate join code | M / Must | Implemented | [6666e20](https://github.com/nguonhour/ClassroomCast/commit/6666e20) |
| T13.40 | Validate active class and eligibility | M / Must | Implemented | [6666e20](https://github.com/nguonhour/ClassroomCast/commit/6666e20) |
| T13.41 | Allocate seats atomically | M / Must | Planned | — |
| T13.42 | Implement automatic admission | M / Must | Planned | — |
| T13.43 | Implement pending request | M / Must | Planned | — |
| T13.44 | Implement approval with final recheck | M / Must | Planned | — |
| T13.45 | Implement rejection | M / Must | Planned | — |
| T13.46 | Issue pending credential | M / Must | Planned | — |
| T13.47 | Exchange admitted session | M / Must | Planned | — |
| T13.48 | Implement status API | M / Must | Planned | — |
| T13.49 | Prevent duplicate requests | M / Must | Planned | — |
| T13.52 | Test last-seat race | M / Must | Planned | — |
| T13.53 | Test rejected and expired requests | M / Must | Planned | — |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.74 | Create broadcast_sessions table | S / Must | Implemented | [1548758](https://github.com/nguonhour/ClassroomCast/commit/1548758) |
| T13.75 | Create media_grants table | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
