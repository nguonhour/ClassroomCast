# Sprint 03 — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 28 December 2026–13 January 2027  
**Team goal** · Demonstrate recovery, diagnostics and reporting in the integrated MVP.  
**Assignments** · 16 individual and 8 shared. [Shared checklist](../README.md#shared-sprint-03)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Reconnection

Prerequisite from the roadmap — Admission and media controls.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.08 | Reissue authorized media token | Issue fresh, short-lived media credentials only after confirming current classroom and media permissions. | M / Must | Planned | — |
| T20.09 | Reconnect subscription | Reconnect an eligible viewer to the active stream after their network connection returns. | M / Must | Planned | — |
| T20.10 | Recover teacher media | Help the teacher restore authorized publication and confirm which tracks are actually live. | M / Must | Planned | — |

## Diagnostics and recovery

Prerequisite from the roadmap — Durable policy and media states.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.23 | Record diagnostic events | Save significant health changes and recovery results so staff can reconstruct an incident. | S / Must | Planned | — |
| T20.28 | Implement recovery API | Accept an authorized recovery request and expose its progress and result. | M / Must | Planned | — |
| T20.29 | Reconcile media state | Compare stored broadcast state with the live media server and resolve discrepancies. | M / Must | Planned | — |
| T20.30 | Reconcile DNS policy | Compare the saved policy state with the filter’s actual settings to identify remaining work. | M / Must | Planned | — |
| T20.31 | Retry owned restoration | Retry restoration for the recorded changes belonging to the affected operation. | M / Must | Planned | — |
| T20.32 | Verify recovery evidence | Repeat the relevant media or DNS checks and record evidence that normal behavior returned. | M / Must | Planned | — |
| T20.37 | Write manual recovery instructions | Write operator steps for finding the affected operation, restoring service and checking the outcome. | S / Must | Planned | — |

## Closure and emergency

Prerequisite from the roadmap — Basic safe closure; recovery.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.42 | Reconcile remaining media grants | Find outstanding viewing or publishing grants during cleanup and revoke them consistently with the media server. | M / Must | Planned | — |
| T20.44 | Verify restoration outcome | Compare network behavior with the saved baseline and record whether restoration actually succeeded. | M / Must | Planned | — |

## Polish and hardening

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T21.28 | Review media permissions | Check that publishing, viewing and revocation honor the user’s classroom and current permissions. | S / Must | Planned | — |
| T21.34 | Review DNS bypass limitations | Document where DNS filtering can enforce the intended restrictions and where coverage is limited. | S / Must | Planned | — |

## Sprint review

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T22.02 | Demonstrate recovery | Demonstrate an interrupted service or operation and show how verified recovery works. | M / Must | Planned | — |
| T22.06 | Conduct retrospective | Review the sprint with the team and agree who will carry out the chosen improvement. | M / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
