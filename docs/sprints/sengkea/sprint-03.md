# Sprint 03 — Sengkea

Teacher, administrator and guest UI, frontend integration and UX

**Planned window** · 28 December 2026–13 January 2027  
**Team goal** · Demonstrate recovery, diagnostics and reporting in the integrated MVP.  
**Assignments** · 34 individual and 8 shared. [Shared checklist](../README.md#shared-sprint-03)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Reconnection

Prerequisite from the roadmap — Admission and media controls.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.01 | Detect guest disconnect | Detect when a guest loses the live connection and mark their connection state so recovery can begin. | M / Must | Planned | — |
| T20.02 | Detect teacher disconnect | Detect the teacher losing connection and alert the classroom without automatically ending the class. | M / Must | Planned | — |
| T20.11 | Create reconnecting screen | Show that the app is trying to reconnect and keep the user informed while it retries. | S / Must | Planned | — |
| T20.12 | Create connection failure screen | Explain when reconnection has failed and show the available retry or rejoin action. | S / Must | Planned | — |
| T20.13 | Create teacher warning | Warn the teacher about the lost connection and show which controls or media need attention. | S / Must | Planned | — |
| T20.14 | Resynchronize REST state | Fetch current classroom state from the API after reconnecting so missed live events do not leave stale information. | M / Must | Planned | — |

## Diagnostics and recovery

Prerequisite from the roadmap — Durable policy and media states.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.24 | Create diagnostics dashboard | Give authorized operators one screen for inspecting service health and recent failures. | S / Must | Planned | — |
| T20.25 | Create service status cards | Show the current health and latest check for each dependency separately. | S / Must | Planned | — |
| T20.26 | Create event list | Display recent diagnostic events with their time, affected service and outcome. | S / Must | Planned | — |
| T20.34 | Create recovery action UI | Offer authorized operators the recovery actions available for the affected service. | S / Must | Planned | — |
| T20.35 | Create confirmation dialog | Show the target and expected impact before the operator confirms recovery. | S / Must | Planned | — |
| T20.36 | Create result display | Show which recovery steps succeeded, failed or still need manual attention. | S / Must | Planned | — |

## Closure and emergency

Prerequisite from the roadmap — Basic safe closure; recovery.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T20.47 | Create closing progress UI | Show which closure steps are complete and which are still running, including media and restoration. | S / Must | Planned | — |
| T20.48 | Create unresolved closure warning | Warn the operator when a class cannot finish closing and show which check needs attention. | S / Must | Planned | — |
| T20.49 | Create ended notification | Tell connected participants the class has ended once the backend confirms the terminal state. | S / Must | Planned | — |

## Search and reports

Prerequisite from the roadmap — Classroom and attendance data.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T21.08 | Create search component | Provide a reusable search field that submits the query and displays the resulting list. | S / Should | Planned | — |
| T21.09 | Create classroom filters | Let users narrow the classroom list with supported filters and clear the selection. | S / Must | Planned | — |
| T21.10 | Create attendance filters | Let the teacher narrow attendance records by criteria such as attendance outcome. | S / Must | Planned | — |
| T21.11 | Create staff search | Help authorized administrators locate a staff account by its identifying details. | S / Should | Planned | — |
| T21.12 | Create audit filters | Let authorized users narrow audit entries by supported fields such as time or action. | S / Must | Planned | — |
| T21.13 | Create summary page | Display the classroom’s final details and outcomes in one view. | S / Must | Planned | — |
| T21.14 | Create attendance statistics | Show attendance counts derived from the recorded data, including unresolved or absent entries. | S / Must | Planned | — |
| T21.15 | Create export actions | Connect download buttons to the appropriate authorized export and show any failure. | S / Must | Planned | — |

## Polish and hardening

Prerequisite from the roadmap — Integrated MVP.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T21.16 | Improve teacher responsive layout | Adapt teacher controls and lists so they remain usable at narrower screen widths. | M / Must | Planned | — |
| T21.17 | Improve guest mobile layout | Make join, status and viewing controls readable and usable on a guest’s phone. | M / Must | Planned | — |
| T21.18 | Improve admin layout | Arrange administrator navigation, forms and lists so common tasks remain easy to reach. | M / Must | Planned | — |
| T21.19 | Standardize loading states | Show a consistent waiting indicator while data or an action is pending. | M / Must | Planned | — |
| T21.20 | Standardize empty states | Explain when a list has no entries and offer the relevant next action if one exists. | M / Must | Planned | — |
| T21.21 | Standardize error states | Show what failed and how the user can retry or recover consistently across screens. | M / Must | Planned | — |
| T21.22 | Standardize notifications | Make success, warning and failure messages recognizable across the application. | M / Must | Planned | — |
| T21.23 | Standardize confirmations | Show the target and effect of important actions before asking the user to confirm. | M / Must | Planned | — |
| T21.24 | Review keyboard access | Navigate key workflows using the keyboard and verify focus is visible and follows a usable order. | S / Must | Planned | — |
| T21.25 | Review contrast | Check text, indicators and controls against their backgrounds so important information stays legible. | S / Should | Planned | — |
| T21.32 | Optimize frontend bundle | Measure the web assets sent to clients and reduce unnecessary downloads. | M / Should | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
