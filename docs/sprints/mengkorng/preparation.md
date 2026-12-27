# Preparation — Mengkong

Application setup, infrastructure, HTTPS and DNS

**Planned window** · 29 November–2 December 2026  
**Team goal** · Review design decisions and establish the local development environment.  
**Assignments** · 16 individual and 3 shared. [Shared checklist](../README.md#shared-preparation)

## Design closure

Prerequisite from the roadmap — T6-T8.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T9.10 | Confirm HTTPS trust approach | Agree how devices on the portable LAN will trust the certificate for the local classroom site. | M / Must | Planned | — |

## Repository and tools

Prerequisite from the roadmap — T9 scope baseline.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.02 | Create monorepo | Put the applications and shared packages in one repository so they can be developed together. | S / Must | Implemented | [88fe40f](https://github.com/nguonhour/ClassroomCast/commit/88fe40f) |
| T11.03 | Configure pnpm workspace | Define the packages pnpm manages and check that one install resolves their shared dependencies. | S / Must | Implemented | [88fe40f](https://github.com/nguonhour/ClassroomCast/commit/88fe40f) |
| T11.04 | Initialize NestJS project | Create the backend application and confirm NestJS starts locally. | M / Must | Implemented | [9cbde6c](https://github.com/nguonhour/ClassroomCast/commit/9cbde6c) |
| T11.05 | Initialize React project | Create the browser application and confirm its first React page loads locally. | M / Must | Implemented | [9899858](https://github.com/nguonhour/ClassroomCast/commit/9899858) |
| T11.06 | Configure environment examples | List required settings and sample values so teammates can create their own local environment files. | S / Must | Implemented | [469e8e3](https://github.com/nguonhour/ClassroomCast/commit/469e8e3) |
| T11.10 | Configure CI build and tests | Have the repository run builds and tests automatically and display failures on the change. | S / Must | Planned | — |
| T11.19 | Write setup guide | Document how a teammate installs dependencies, starts services and checks the application. | S / Must | Implemented | [5ac3ecb](https://github.com/nguonhour/ClassroomCast/commit/5ac3ecb) |

## Infrastructure feasibility

Prerequisite from the roadmap — Repository bootstrap.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.21 | Prepare Ubuntu host | Prepare the portable server with the software and local network settings needed to host the classroom. | S / Must | Planned | — |
| T11.22 | Configure Docker Compose | Define how the local services start together and which ports and data volumes each uses. | S / Must | Implemented | [ccf391d](https://github.com/nguonhour/ClassroomCast/commit/ccf391d) |
| T11.23 | Configure database container with Sengleang | Agree on PostgreSQL settings with Sengleang and confirm the API can reach the container. | S / Must | Implemented | [ccf391d](https://github.com/nguonhour/ClassroomCast/commit/ccf391d) |
| T11.24 | Configure Nginx | Configure the local HTTPS entry point to forward requests to the right application or service. | S / Must | Planned | — |
| T11.25 | Configure local DNS | Make classroom hostnames resolve to the portable host on the classroom LAN. | S / Must | Planned | — |
| T11.26 | Verify trusted HTTPS on fresh clients | Open the local HTTPS site on a freshly configured client and confirm the browser trusts it. | M / Must | Done | [I1 · Trusted HTTPS on two fresh clients](../ClassroomCast_Sprint_1_Report.md#10-improvement-action-plan) |
| T11.27 | Host LiveKit | Start the local media server and confirm classroom clients can reach its signaling and media services. | M / Must | Planned | — |
| T11.35 | Verify local paths with WAN disconnected | Disconnect the internet uplink and verify joining, classroom controls and local media still work. | M / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
