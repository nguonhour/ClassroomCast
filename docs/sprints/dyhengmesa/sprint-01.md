# Sprint 01 — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 11 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Sprint 1 status

**Done · 18 December 2026.** The [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) covers 11 individual tasks and all four shared tasks.

### Earlier implementation notes

Media token APIs (`T13.76`–`T13.77`), backend broadcast/guest-stream lifecycle APIs (`T13.79`, `T13.81`–`T13.82`), verified SFU stop (`T13.84`), closure revocation (`T13.85`), media termination e2e test (`T13.86`, `2/2` passed locally against Docker PostgreSQL + LiveKit), and Scrum Master Sprint 1 records (`T11.37`, `T11.40`, `T14.02`) are evidenced. Next: wire browser capture/playback UI for `T13.79`/`T13.81`/`T13.82` and run the shared two-viewer & safe-closure test (`T13.90`) once `apps/web` screens and `T11.26` HTTPS are ready.

## Sprint planning

Prerequisite from the roadmap — Design baseline for selected work.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T11.37 | Confirm sprint goal | Agree on what the team will demonstrate by the end of the sprint. | M / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |
| T11.40 | Update backlog and dependencies | Order the work and record which tasks must finish before others can start. | M / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T13.76 | Implement publish token API | Issue a short-lived publishing credential after checking the teacher owns the classroom. | M / Must | Done | **Implemented** · [0fcdaf0](https://github.com/nguonhour/ClassroomCast/commit/0fcdaf0) |
| T13.77 | Implement subscribe token API | Issue a viewing credential only to an admitted guest authorized for the broadcast. | M / Must | Done | **Implemented** · [3b0beb1](https://github.com/nguonhour/ClassroomCast/commit/3b0beb1) |
| T13.79 | Implement screen capture | Ask the teacher to choose a screen or window and capture the selected video track. | M / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |
| T13.81 | Publish screen | Send the captured screen track to the classroom’s LiveKit room. | M / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |
| T13.82 | Subscribe guest | Connect an authorized guest to the teacher’s published track so it can play in the browser. | M / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |
| T13.84 | Stop broadcast | Stop publication and confirm that the classroom stream has stopped at the media server. | M / Must | Done | **Implemented** · [bf92d66](https://github.com/nguonhour/ClassroomCast/commit/bf92d66) |
| T13.85 | Revoke grants and terminate media at closure | Withdraw classroom media permissions and close active media connections when the class ends. | M / Must | Done | **Implemented** · [2b43423](https://github.com/nguonhour/ClassroomCast/commit/2b43423) |
| T13.86 | Verify media termination | Check that existing viewers lose the stream and old grants cannot restore access after closure. | M / Must | Done | **Test added** · [765ce35](https://github.com/nguonhour/ClassroomCast/commit/765ce35) · attach execution result |

## Review

Prerequisite from the roadmap — Sprint 1 integrated build.

| Task | Deliverable | What you do | Size / priority | Status | Earlier evidence or approval |
| --- | --- | --- | --- | --- | --- |
| T14.02 | Record completed and incomplete tasks | Record which tasks have acceptance evidence and which still need work or review. | S / Must | Done | [Sprint 1 review](../ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |

## Earlier review and carry-over notes

- **Test results:** API media unit suites (`15 suites`, `149 tests`) passed; `T13.86` integration test (`apps/api/test/media-termination.e2e-spec.ts`) passed `2/2` against local Docker PostgreSQL + LiveKit (`0.622 s`).
- **Blockers / open decisions:** Browser screen capture and two-viewer LAN testing (`T13.79`, `T13.81`, `T13.82`, `T13.90`) wait on Sprint 1 frontend UI (`apps/web`) and `T11.26` fresh-client HTTPS trust. Formal `Done` acceptance for `T13.84`–`T13.86` also tracks `D08`/`D23` confirmation and Sprint Review (`T14.01`, `T14.03`).
- **Carry-over to Sprint 02:** Browser-side `T13.79`, `T13.81`, `T13.82`, plus shared `T11.38`, `T13.90`, `T14.01`, `T14.04`. See full team breakdown in [Sprint 01 review summary](../sprint-01-review-summary.md).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
