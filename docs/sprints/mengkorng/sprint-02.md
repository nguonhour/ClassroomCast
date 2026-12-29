# Sprint 02 — Mengkong

Application setup, infrastructure, HTTPS and DNS

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 4 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)
**Supporting records** · [Implementation](sprint-02-implementation.md) · [Technical notes](sprint-02-technical-notes.md) · [Testing](sprint-02-testing.md)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.82 | Build affected-client probe | Run checks from a client affected by the policy so the results reflect what a guest experiences. | M / Must | Tested locally — one live device run passed; not yet reviewed | Phase 1 host checks and Phase 2 teacher-started device probe. Automated tests with fake AdGuard: see [testing](../../testing/README.md#affected-client-probe-t1682-phase-2). On 29 Dec 2026 one iPhone on the development LAN returned `CONFIRMED_BLOCKED` (`OWNED_RULE_FILTERED`), confirmed by tcpdump, after a probe fetch fix that is not yet committed ([live lifecycle test](../sprint-02-evidence/classroom-live-lifecycle-2026-12-29/README.md)). Shared AdGuard target; one device only. Scope: [decision log](../../project-management/decision-log.md). |
| T16.85 | Verify local classroom paths | Verify local name resolution, guest joining, classroom controls and media still work with restrictions active. | M / Must | Tested locally — one live device run passed; not yet reviewed | On 29 Dec 2026, with restrictions verified, one iPhone resolved and loaded `classroomcast.test`, joined, received the teacher's screen and audio, and was admitted and blocked by the teacher; `example.com` was blocked ([live connectivity test](../sprint-02-evidence/classroom-connectivity-2026-12-29/README.md)). Not tested: other controls (remove, reject, replace code, reconnect after block), other devices and browsers, or a DNS capture. Shared AdGuard target. |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T17.07 | Test local connectivity | Check that local clients can still join, use controls and receive media during the integrated workflow. | M / Must | In progress — first live run passed with one device | On 29 Dec 2026 one iPhone joined a restricted class, stayed connected, received the teacher's screen and audio, and could open `example.com` again after End ([live connectivity test](../sprint-02-evidence/classroom-connectivity-2026-12-29/README.md)). Remaining: several clients at once, other browsers, student-side controls, a committed build. |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T18.01 | Prepare demo environment | Prepare the portable host, test accounts, network and browsers needed for the midterm demonstration. | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
