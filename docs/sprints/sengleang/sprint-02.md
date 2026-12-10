# Sprint 02 — Sengleang

Database, REST APIs, admission and attendance

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 30 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Participant management

Prerequisite from the roadmap — Admission and media grants.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T16.01 | Implement participant list API | M / Must | Planned | — |
| T16.02 | Implement detail API | M / Must | Planned | — |
| T16.03 | Implement remove API | M / Must | Planned | — |
| T16.04 | Implement block API | M / Must | Planned | — |
| T16.05 | Enforce class-scoped block | M / Must | Planned | — |

## Attendance

Prerequisite from the roadmap — Confirmed attendance rules; admission.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T16.18 | Create expected_roster table | S / Must | Planned | — |
| T16.19 | Create attendance_records table | S / Must | Planned | — |
| T16.20 | Implement roster list API | M / Must | Planned | — |
| T16.21 | Implement add entry | M / Must | Planned | — |
| T16.22 | Implement edit entry | M / Must | Planned | — |
| T16.23 | Implement remove entry | M / Must | Planned | — |
| T16.24 | Implement CSV import | M / Must | Planned | — |
| T16.25 | Implement roster matching | M / Must | Planned | — |
| T16.26 | Implement present classification | M / Must | Planned | — |
| T16.27 | Implement late classification | M / Must | Planned | — |
| T16.28 | Implement absent finalization | M / Must | Planned | — |
| T16.29 | Implement teacher correction | M / Must | Planned | — |
| T16.37 | Test threshold and unmatched guests | M / Must | Planned | — |
| T16.38 | Test duplicate attendance and finalization | M / Must | Planned | — |

## Restriction profiles

Prerequisite from the roadmap — Policy authority confirmed.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T16.55 | Finalize profile schema | M / Must | Planned | — |
| T16.56 | Create restriction_rules table | S / Must | Planned | — |

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T16.72 | Create policy_leases table | S / Must | Planned | — |
| T16.73 | Create policy_operations table | S / Must | Planned | — |
| T16.77 | Implement exclusive lease | M / Must | Planned | — |
| T16.79 | Persist baseline and desired snapshots | M / Must | Planned | — |
| T16.87 | Persist owned changes | M / Must | Planned | — |

## Administration

Prerequisite from the roadmap — Auth and audit schema.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T16.104 | Create settings table | S / Must | Planned | — |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T17.01 | Test roster and attendance | M / Must | Planned | — |
| T17.02 | Test admission regression | M / Must | Planned | — |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task | Deliverable | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- |
| T18.05 | Prepare attendance demo | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
