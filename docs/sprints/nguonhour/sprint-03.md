# Sprint 03 — Nguonhour

Team representative, backend, authentication and classroom management

**Planned window** · 28 December 2026–13 January 2027  
**Team goal** · Demonstrate recovery, diagnostics and reporting in the integrated MVP.  
**Assignments** · 12 individual and 8 shared. [Shared checklist](../README.md#shared-sprint-03)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Reconnection

Prerequisite from the roadmap — Admission and media controls.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.03 | Implement reconnect API | Let a returning client request access to its existing classroom session. | M / Must | Planned | — |
| T20.07 | Reject blocked or ended sessions | Refuse reconnection when the participant is blocked or the classroom has ended. | M / Must | Planned | — |

## Diagnostics and recovery

Prerequisite from the roadmap — Durable policy and media states.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.27 | Authorize recovery | Check the operator’s role and scope before allowing any recovery action. | M / Must | Planned | — |
| T20.33 | Preserve unresolved recovery state | Keep unfinished recovery work visible and durable when verification still fails. | M / Must | Planned | — |

## Closure and emergency

Prerequisite from the roadmap — Basic safe closure; recovery.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.39 | Strengthen closing state | Keep the class in closing until required shutdown steps are accounted for, including after a restart. | M / Must | Planned | — |
| T20.40 | Recheck admission and publication races | Start closure while admission or publication is underway and check neither grants new access after closing starts. | M / Must | Planned | — |
| T20.41 | Recheck reconnect race | Try reconnecting as closure begins and verify a returning client cannot regain access to the closing class. | M / Must | Planned | — |
| T20.45 | Implement durable expiry | Persist the expiry deadline so automatic closure still happens when a server restarts. | M / Must | Planned | — |
| T20.46 | Implement authorized emergency stop | Allow an authorized operator to trigger emergency shutdown and track the resulting cleanup. | M / Must | Planned | — |

## Search and reports

Prerequisite from the roadmap — Classroom and attendance data.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T21.07 | Implement audit filtering and export | Filter audit records and export only the results the requester may see. | M / Must | Planned | — |

## Polish and hardening

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T21.27 | Review auth and socket security | Review session validation and socket room membership against the agreed staff and guest access rules. | S / Must | Planned | — |

## Sprint review

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T22.01 | Review feature completion | Compare delivered features with sprint acceptance criteria and identify anything still missing evidence. | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
