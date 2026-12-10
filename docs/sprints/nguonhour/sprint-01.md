# Sprint 01 — Nguonhour

Representative, backend, guest UI and integration

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 49 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

Staff login, logout, profile and guard tested locally. Review T12.14, then implement T12.15 role authorization.

## Sprint planning

Prerequisite from the roadmap — Design baseline for selected work.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T11.39 | Assign primary owners | M / Must | Planned | — |

## Authentication database and API

Prerequisite from the roadmap — Repository and database ready.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T12.06 | Implement password hashing | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.07 | Implement login validation | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.08 | Implement login API | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.09 | Implement logout API | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.10 | Implement current-user API | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.11 | Implement session expiry | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.12 | Implement secure cookies | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.13 | Implement CSRF protection | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.14 | Implement authentication guard | M / Must | Tested locally | [Staff guard](../../../apps/api/src/modules/auth/staff-auth.guard.ts) · working tree, 7 Jest and 1 Chromium test passed |
| T12.15 | Implement role guard | M / Must | Planned | — |
| T12.16 | Implement rate limiting | M / Must | Planned | — |
| T12.18 | Test invalid credentials and disabled users | M / Must | Tested locally | [Staff-auth suite](../../../apps/api/test/jest/auth/staff-auth.e2e-spec.ts) · 7 passed locally |
| T12.19 | Test unauthorized roles | M / Must | Planned | — |

## Classroom lifecycle

Prerequisite from the roadmap — Auth guards and schema.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.04 | Implement create API | S / Must | Planned | — |
| T13.05 | Implement list API | M / Must | Planned | — |
| T13.06 | Implement detail API | M / Must | Planned | — |
| T13.07 | Implement edit API | M / Must | Planned | — |
| T13.08 | Implement cancel API | M / Must | Planned | — |
| T13.09 | Implement ownership checks | M / Must | Planned | — |
| T13.13 | Implement start API | M / Must | Planned | — |
| T13.14 | Implement lifecycle transitions | M / Must | Planned | — |
| T13.15 | Implement end API | M / Must | Planned | — |
| T13.17 | Record lifecycle audit events | S / Must | Planned | — |
| T13.18 | Reject new operations during closure | M / Must | Planned | — |
| T13.19 | Test state transitions and ownership | M / Must | Planned | — |

## Guest admission service

Prerequisite from the roadmap — Classroom state and code validation.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.50 | Add admission rate limits | M / Must | Planned | — |
| T13.51 | Verify class-scoped authorization | M / Must | Planned | — |

## Guest and approval UI

Prerequisite from the roadmap — Admission contract; integrate after APIs.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.54 | Create guest landing page | S / Must | Planned | — |
| T13.55 | Create join code input | S / Must | Planned | — |
| T13.56 | Create guest name input | S / Must | Planned | — |
| T13.57 | Connect admission API | M / Must | Planned | — |
| T13.58 | Create waiting screen | S / Must | Planned | — |
| T13.59 | Create rejection screen | S / Must | Planned | — |
| T13.60 | Create full-class state | S / Must | Planned | — |
| T13.61 | Create invalid-code state | S / Must | Planned | — |
| T13.62 | Create ended state | S / Must | Planned | — |
| T13.66 | Test guest admission states | M / Must | Planned | — |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T13.67 | Initialize Socket.IO server | M / Must | Planned | — |
| T13.68 | Initialize Socket.IO client | M / Must | Planned | — |
| T13.69 | Authenticate sockets | M / Must | Planned | — |
| T13.70 | Authorize rooms | M / Must | Planned | — |
| T13.71 | Emit admission events | M / Must | Planned | — |
| T13.73 | Update guest status | M / Must | Planned | — |
| T13.78 | Verify media authorization | M / Must | Planned | — |
| T13.83 | Create guest player | S / Must | Planned | — |
| T13.88 | Handle media failure | M / Must | Planned | — |
| T13.89 | Preserve unresolved closing state | M / Must | Planned | — |

## Review

Prerequisite from the roadmap — Sprint 1 integrated build.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T14.03 | Review acceptance evidence | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
