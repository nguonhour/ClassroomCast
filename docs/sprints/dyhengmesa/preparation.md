# Preparation — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 29 November–2 December 2026  
**Team goal** · Review design decisions and establish the local development environment.  
**Assignments** · 10 individual and 3 shared. [Shared checklist](../README.md#shared-preparation)

## Design closure

Prerequisite from the roadmap — T6-T8.

| Task  | Deliverable                      | Size / priority | Status  | Evidence |
| ----- | -------------------------------- | --------------- | ------- | -------- |
| T9.09 | Update policy and recovery flows | M / Must        | Planned | —        |
| T9.11 | Update test cases                | M / Must        | Planned | —        |

## Repository and tools

Prerequisite from the roadmap — T9 scope baseline.

| Task   | Deliverable                   | Size / priority | Status      | Evidence                                                             |
| ------ | ----------------------------- | --------------- | ----------- | -------------------------------------------------------------------- |
| T11.09 | Create issue and PR templates | S / Must        | Implemented | [1e4ad0e](https://github.com/nguonhour/ClassroomCast/commit/1e4ad0e) |

## Infrastructure feasibility

Prerequisite from the roadmap — Repository bootstrap.

| Task   | Deliverable                           | Size / priority | Status         | Evidence                                                                                                             |
| ------ | ------------------------------------- | --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------- |
| T11.28 | Install LiveKit SDK                   | M / Must        | Implemented    | [API dependency list](../../../apps/api/package.json)                                                                |
| T11.29 | Test screen capture and publication   | M / Must        | Planned        | —                                                                                                                    |
| T11.30 | Test two subscriptions                | M / Must        | Planned        | —                                                                                                                    |
| T11.31 | Test supported audio                  | M / Must        | Planned        | —                                                                                                                    |
| T11.32 | Install AdGuard Home                  | M / Must        | Planned        | —                                                                                                                    |
| T11.33 | Test baseline snapshot                | M / Must        | Tested locally | [14d0d96](https://github.com/nguonhour/ClassroomCast/commit/14d0d96) · `3/3` PostgreSQL e2e tests passed (`0.439 s`) |
| T11.34 | Test isolated restriction and restore | M / Must        | Tested locally | [ffa43b8](https://github.com/nguonhour/ClassroomCast/commit/ffa43b8) · `3/3` PostgreSQL e2e tests passed             |

## Review and carry-over

- **Tested locally:** `T11.33` (`policy-baseline-snapshot.e2e-spec.ts`, `3/3` passed against local Docker PostgreSQL) and `T11.34` (`policy-isolated-restore.e2e-spec.ts`, `3/3` passed against local Docker PostgreSQL).
- **Carry-over:** Browser media feasibility checks (`T11.29`–`T11.31`) carry over to Sprint 02 alongside `T11.26` HTTPS trust and `T13.90` two-viewer testing; `T11.32` (AdGuard Home installation) and design updates (`T9.09`, `T9.11`) remain `Planned` for Sprint 02/03 policy enforcement work.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
