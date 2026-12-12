# Preparation — Nguonhour

Representative, backend, guest UI and integration

**Planned window** · 29 November–2 December 2026  
**Team goal** · Review design decisions and establish the local development environment.  
**Assignments** · 8 individual and 3 shared. [Shared checklist](../README.md#shared-preparation)

## Design closure

Prerequisite from the roadmap — T6-T8.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T9.01 | Record teacher decisions | Write down what the teacher accepted, what needs revision and which questions still need an answer. | S / Must | Planned | — |
| T9.02 | Revise portable-only scope | Update the scope so the MVP can run on the teacher’s portable local network. | M / Must | Planned | — |
| T9.03 | Revise role permissions | List the actions each staff role and each guest may perform, including where classroom ownership matters. | M / Must | Planned | — |
| T9.08 | Update guest mockups | Show what guests see when joining, waiting, watching and leaving a classroom. | M / Must | Planned | — |

## Repository and tools

Prerequisite from the roadmap — T9 scope baseline.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.01 | Confirm repository and invite members | Confirm the team repository and give each member the access needed to contribute. | M / Must | Planned | — |
| T11.08 | Configure branch protection | Set the agreed merge and review rules on the shared branches. | S / Must | Planned | — |
| T11.17 | Configure API client | Connect the web application to the configured API address and handle session cookies on requests. | S / Must | Implemented | [Web API client](../../../apps/web/src/shared/lib/api-client.ts) |
| T11.18 | Configure React Router | Map browser URLs to React pages so users can navigate and open a page directly. | S / Must | Implemented | [Application router](../../../apps/web/src/app/router.tsx) |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
