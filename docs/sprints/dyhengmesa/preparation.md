# Preparation — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 29 November–2 December 2026  
**Team goal** · Review design decisions and establish the local development environment.  
**Assignments** · 10 individual and 3 shared. [Shared checklist](../README.md#shared-preparation)

## Design closure

Prerequisite from the roadmap — T6-T8.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T9.09 | Update policy and recovery flows | Diagram how restrictions are applied, checked and restored, including what happens when a step fails. | M / Must | Planned | — |
| T9.11 | Update test cases | Turn the revised requirements into scenarios with observable pass conditions. | M / Must | Planned | — |

## Repository and tools

Prerequisite from the roadmap — T9 scope baseline.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.09 | Create issue and PR templates | Provide forms that prompt contributors for the issue, change, test results and review details. | S / Must | Implemented | [1e4ad0e](https://github.com/nguonhour/ClassroomCast/commit/1e4ad0e) |

## Infrastructure feasibility

Prerequisite from the roadmap — Repository bootstrap.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.28 | Install LiveKit SDK | Add the LiveKit library needed to connect the application to the local media server. | M / Must | Implemented | [API dependency list](../../../apps/api/package.json) |
| T11.29 | Test screen capture and publication | Share a screen from a teacher browser and check that the media server receives the track. | M / Must | Planned | — |
| T11.30 | Test two subscriptions | Connect two viewers to one teacher broadcast and check that both receive the screen. | M / Must | Planned | — |
| T11.31 | Test supported audio | Record which browser and source combinations actually deliver microphone or shared audio. | M / Must | Planned | — |
| T11.32 | Install AdGuard Home | Set up the DNS filtering service on the authorized test network. | M / Must | Planned | — |
| T11.33 | Test baseline snapshot | Capture the DNS settings before applying a rule and check the snapshot against the running service. | M / Must | Planned | — |
| T11.34 | Test isolated restriction and restore | Apply a sample restriction on the isolated network, remove it and verify the previous behavior returns. | M / Must | Planned | — |

## Review and carry-over

- **Tested locally:** `T11.33` (`policy-baseline-snapshot.e2e-spec.ts`, `3/3` passed against local Docker PostgreSQL) and `T11.34` (`policy-isolated-restore.e2e-spec.ts`, `3/3` passed against local Docker PostgreSQL).
- **Carry-over:** Browser media feasibility checks (`T11.29`–`T11.31`) carry over to Sprint 02 alongside `T11.26` HTTPS trust and `T13.90` two-viewer testing; `T11.32` (AdGuard Home installation) and design updates (`T9.09`, `T9.11`) remain `Planned` for Sprint 02/03 policy enforcement work.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
