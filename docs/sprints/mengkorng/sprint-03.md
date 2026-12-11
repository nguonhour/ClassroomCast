# Sprint 03 — Mengkong

Application setup, infrastructure, HTTPS and DNS

**Planned window** · 28 December 2026–13 January 2027  
**Team goal** · Demonstrate recovery, diagnostics and reporting in the integrated MVP.  
**Assignments** · 10 individual and 8 shared. [Shared checklist](../README.md#shared-sprint-03)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Diagnostics and recovery

Prerequisite from the roadmap — Durable policy and media states.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.17 | Implement backend health check | Probe the API and report whether it responds on the local network. | M / Must | Planned | — |
| T20.18 | Implement database health check | Check the application can reach PostgreSQL and execute a simple query. | M / Must | Planned | — |
| T20.19 | Implement LiveKit health check | Check that the application can reach the local LiveKit service. | M / Must | Planned | — |
| T20.20 | Implement DNS health check | Resolve known test names through the configured classroom DNS service and record the result. | M / Must | Planned | — |
| T20.21 | Implement HTTPS readiness check | Verify the classroom hostname and certificate allow a trusted HTTPS connection from a client. | M / Must | Planned | — |
| T20.22 | Implement diagnostics summary | Combine the individual service results while preserving which dependencies are degraded or unreachable. | M / Must | Planned | — |

## Polish and hardening

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T21.26 | Remove runtime CDN dependencies | Bundle the fonts, scripts and other assets needed at runtime so the classroom works without internet access. | M / Must | Planned | — |
| T21.30 | Review secrets and dependencies | Review where credentials are stored and check dependency versions for known maintenance or security issues. | S / Must | Planned | — |
| T21.33 | Optimize media hosting | Measure the local media host under viewer load and tune it using observed resource usage. | M / Should | Planned | — |

## Sprint review

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T22.05 | Prepare release candidate | Package the tested build and record its version and configuration for acceptance testing. | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
