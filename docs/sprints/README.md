# Member sprint tracker

**18 December 2026 · Sprint 1 complete.** The [Sprint 1 review](ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) approved 122 individual and 4 shared tasks. T11.26 is a separate preparation task. Select a member and period to see their assignments, dependencies and evidence. Dates are roadmap windows. [Development roadmap](../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf) · [Update template](sprint-template.md)

| Member | Preparation | Sprint 01 | Sprint 02 | Sprint 03 | Earlier evidence | Sprint 1 outcome |
| --- | --- | --- | --- | --- | --- | --- |
| Nguonhour | [8 tasks](nguonhour/preparation.md) | [39 tasks](nguonhour/sprint-01.md) | [22 tasks](nguonhour/sprint-02.md) | [12 tasks](nguonhour/sprint-03.md) | [T11.39](nguonhour/sprint-01.md#L39) **Done** · Nguonhour confirmed primary owners on 18 Dec 2026. Staff authentication and teacher classroom create, list, detail, edit, cancel, start and end tested locally (#36, `6d10140`). Guest admission UI (`T13.54–T13.62`, `T13.66`) handed over to Sengkea and tested locally on `feat/guest-admission-ui` (12 Vitest tests, 53/53 web tests passing). Lifecycle checks (`T13.17–T13.19`) and Socket.IO authentication, room authorization and admission events with guest status updates (`T13.67–T13.71`, `T13.73`) tested locally. [PR #44](https://github.com/nguonhour/ClassroomCast/pull/44) merged T13.70, T13.71 and T13.73 into `develop`. Media authorization (`T13.78`) passed 6 HTTP tests and 107 media unit tests locally. Guest playback (`T13.83`) tested in Chromium with local LiveKit. Media failure recovery (`T13.88`) passed 71 web Vitest tests and its Chromium failure scenario. T13.89 closure recovery passed 7 service tests, the isolated database recovery test, and the web closure tests; the full LiveKit-backed test is blocked by local token-signature configuration. | Done · 39 individual tasks and 4 shared tasks. |
| Mengkong | [16 tasks](mengkorng/preparation.md) | [0 tasks](mengkorng/sprint-01.md) | [4 tasks](mengkorng/sprint-02.md) | [10 tasks](mengkorng/sprint-03.md) | Workspace, app scaffolds and Docker setup present. | Done · T11.26 verified and 4 shared tasks. |
| Sengleang | [6 tasks](sengleang/preparation.md) | [31 tasks](sengleang/sprint-01.md) | [30 tasks](sengleang/sprint-02.md) | [13 tasks](sengleang/sprint-03.md) | Auth schema, join-code lifecycle, eligibility, seat allocation and the admission flow (T13.41–T13.45, T13.52) merged in #25; admission_requests, participant_sessions and media_grants merged in #26 (T13.36, T13.38, T13.75), not approved (CR-02); session persistence tests (T12.17) added; student credential, admitted session, status API and duplicate rule (T13.46–T13.49) built provisionally, D03 pending; T13.49 tested locally, including a retry after a lost first response (`requestKey`, #29). | Done · 31 individual tasks and 4 shared tasks. |
| Sengkea | [5 tasks](sengkea/preparation.md) | [41 tasks](sengkea/sprint-01.md) | [37 tasks](sengkea/sprint-02.md) | [34 tasks](sengkea/sprint-03.md) | Preparation UI setup (`T11.07`, `T11.14–T11.16`) and staff auth (`T12.20–T12.28`) merged in #32; guest admission UI (`T13.54–T13.62`, `T13.66`) merged in #39; teacher classroom UI & live lifecycle API integration (`T13.20–T13.35`, `T13.63–T13.65`, `T13.80`, `T13.87`) merged in #35 & #40; realtime teacher waiting-room Socket.IO updates (`T13.72`) implemented and tested locally on `feat/teacher-waiting-realtime` (74/74 web Vitest tests passing). | Done · 41 individual tasks and 4 shared tasks. |
| Dyhengmesa | [10 tasks](dyhengmesa/preparation.md) | [11 tasks](dyhengmesa/sprint-01.md) | [35 tasks](dyhengmesa/sprint-02.md) | [16 tasks](dyhengmesa/sprint-03.md) | Media token APIs, stop and closure operations present. Sprint 2: participant media revocation (`T16.06–T16.08`) merged in [PR #54](https://github.com/nguonhour/ClassroomCast/pull/54) (`ba0eea3`); broadcast controls & audio (`T16.39–T16.43`, `T16.52`, `T16.54`) tested locally on `feat/broadcast-controls-audio` (`6141d9e`); restriction profile APIs & rule validation (`T16.57–T16.62`, `T16.64`, `T16.71`) tested locally on `feat/restriction-profile-apis` (29 API unit suites + 3 PostgreSQL E2E suites + Postman). | Done · 11 individual tasks and 4 shared tasks. |

The **What you do** column explains the intended outcome. For the design behind the tasks, see the [API contracts](../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf), [database design](../plan-in-decade/ClassroomCast_Data_Design_and_Future_Comparison.pdf) and [testing plan](../plan-in-decade/ClassroomCast_Testing_and_Evaluation_Design.pdf).

## Updating progress

Each numbered link counts individual assignments. Shared tasks appear once below. The roadmap spells Mengkong’s name “Mengkong”; his folder uses the requested spelling `mengkorng/`.

**Planned** means the roadmap assigns the work and this tracker has no verified update. Use **In progress** or **Blocked** when the owner supplies an update. **Implemented**, **Test added** and **Tested locally** identify the evidence available. Mark **Done** after review and owner acceptance, with a link to the change and its test or review result. A commit documents a contribution; the owner column follows the roadmap.

Update the member task row and the dashboard together. Record blockers with the dependency and next action. At review, list any carry-over by task ID and destination sprint.

## Shared preparation

| Task | Shared deliverable | What you do | Status | Coordinator / evidence |
| --- | --- | --- | --- | --- |
| T9.12 | Review traceability and obtain design decision | Trace each selected requirement to a design and test, then record the reviewer’s decision. | Planned | To confirm |
| T11.20 | Verify local setup on each computer | Have each teammate follow the setup steps on their own machine and record any failures. | Planned | To confirm |
| T11.36 | Record spike evidence and blockers | Record the setup, observed results and outstanding blockers from the feasibility tests. | Planned | To confirm |

## Shared sprint-01

| Task | Shared deliverable | What you do | Status | Coordinator / evidence |
| --- | --- | --- | --- | --- |
| T11.38 | Estimate ready tasks | Estimate the effort for work that is ready to start. Flag dependencies that could change the estimate. | Done | [Sprint 1 review](ClassroomCast_Sprint_1_Report.md#8-sprint-review-results) |
| T13.90 | Test two viewers and safe closure | Admit two viewers, confirm both receive the teacher’s screen, then end the class and check that both lose access. | Done | [Three-device test](sprint-01-testing.md#t1390-team-demonstration) |
| T14.01 | Run regression and demo | Rerun the main Sprint 1 workflows on the integrated build and demonstrate them. Record the results and any failures. | Done | [Regression results](sprint-01-testing.md) |
| T14.04 | Retrospective | Discuss what helped or slowed the team and agree on one improvement to try next sprint. | Done | [Retrospective](ClassroomCast_Sprint_1_Report.md#9-sprint-retrospective-results) |

## Shared sprint-02

| Task | Shared deliverable | What you do | Status | Coordinator / evidence |
| --- | --- | --- | --- | --- |
| T16.17 | Test removal and blocked reconnect denial | Verify removal stops an active session and a blocked participant cannot regain access by reconnecting. | Planned | To confirm |
| T16.98 | Test failure and lease conflicts | Exercise failed policy changes and competing lease requests; verify the scope remains recoverable. | Planned | To confirm |
| T17.11 | Run regression and fix blockers | Run the combined regression suite, fix defects that prevent the demo and rerun the affected cases. | Planned | To confirm |
| T18.06 | Rehearse | Run the demonstration together in order and resolve timing or handoff problems. | Planned | To confirm |

## Shared sprint-03

| Task | Shared deliverable | What you do | Status | Coordinator / evidence |
| --- | --- | --- | --- | --- |
| T20.15 | Test disconnect and reconnect | Disconnect and reconnect test clients, then verify identity, seat, attendance and media access. | Planned | To confirm |
| T20.38 | Test interrupted operations | Interrupt apply, restore or media operations and verify recovery resumes from recorded state. | Planned | To confirm |
| T20.50 | Test expiry and emergency stop | Exercise automatic expiry and authorized emergency stop, then check access, media and restoration outcomes. | Planned | To confirm |
| T21.35 | Test WAN-disconnected operation | Disconnect the WAN and verify the local classroom can still run its core workflows. | Planned | To confirm |
| T21.36 | Run preliminary capacity test | Increase the number of test clients gradually and record the measured limits and conditions. | Planned | To confirm |
| T21.37 | Fix integration defects | Fix defects found when modules run together and rerun the scenarios that exposed them. | Planned | To confirm |
| T22.03 | Demonstrate lifecycle | Walk through creating, running and safely ending a classroom using the integrated build. | Planned | To confirm |
| T22.04 | Review defects | Review open defects, their impact and who will resolve or track each one. | Planned | To confirm |
