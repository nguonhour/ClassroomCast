# Sprint 01 — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 11 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

Media token APIs, stop and closure operations present. Attach the closure test result (T13.86) and verify capture and subscription with two viewers (T13.90).

## Sprint planning

Prerequisite from the roadmap — Design baseline for selected work.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.37 | Confirm sprint goal | Agree on what the team will demonstrate by the end of the sprint. | M / Must | Planned | — |
| T11.40 | Update backlog and dependencies | Order the work and record which tasks must finish before others can start. | M / Must | Planned | — |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.76 | Implement publish token API | Issue a short-lived publishing credential after checking the teacher owns the classroom. | M / Must | Implemented | [0fcdaf0](https://github.com/nguonhour/ClassroomCast/commit/0fcdaf0) |
| T13.77 | Implement subscribe token API | Issue a viewing credential only to an admitted guest authorized for the broadcast. | M / Must | Implemented | [3b0beb1](https://github.com/nguonhour/ClassroomCast/commit/3b0beb1) |
| T13.79 | Implement screen capture | Ask the teacher to choose a screen or window and capture the selected video track. | M / Must | Planned | — |
| T13.81 | Publish screen | Send the captured screen track to the classroom’s LiveKit room. | M / Must | Planned | — |
| T13.82 | Subscribe guest | Connect an authorized guest to the teacher’s published track so it can play in the browser. | M / Must | Planned | — |
| T13.84 | Stop broadcast | Stop publication and confirm that the classroom stream has stopped at the media server. | M / Must | Implemented | [bf92d66](https://github.com/nguonhour/ClassroomCast/commit/bf92d66) |
| T13.85 | Revoke grants and terminate media at closure | Withdraw classroom media permissions and close active media connections when the class ends. | M / Must | Implemented | [2b43423](https://github.com/nguonhour/ClassroomCast/commit/2b43423) |
| T13.86 | Verify media termination | Check that existing viewers lose the stream and old grants cannot restore access after closure. | M / Must | Test added | [765ce35](https://github.com/nguonhour/ClassroomCast/commit/765ce35) · attach execution result |

## Review

Prerequisite from the roadmap — Sprint 1 integrated build.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T14.02 | Record completed and incomplete tasks | Record which tasks have acceptance evidence and which still need work or review. | S / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
