# Sprint 02 — Mengkong

Application setup, infrastructure, HTTPS and DNS

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 4 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.82 | Build affected-client probe | Run checks from a client affected by the policy so the results reflect what a guest experiences. | M / Must | In progress — implemented and tested locally; live device test pending | Phase 1 host checks and Phase 2 teacher-started device probe (API only). Automated tests with fake AdGuard: see [testing](../../testing/README.md#affected-client-probe-t1682-phase-2). Not yet run on a student device on the test LAN. Scope: [decision log](../../project-management/decision-log.md). |
| T16.85 | Verify local classroom paths | Verify local name resolution, guest joining, classroom controls and media still work with restrictions active. | M / Must | Planned | — |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T17.07 | Test local connectivity | Check that local clients can still join, use controls and receive media during the integrated workflow. | M / Must | Planned | — |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T18.01 | Prepare demo environment | Prepare the portable host, test accounts, network and browsers needed for the midterm demonstration. | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
