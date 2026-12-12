# Member sprint tracker

Status snapshot for 10 December 2026. Select a member and period to see their assignments, dependencies and evidence. Dates are roadmap windows. [Development roadmap](../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf) · [Update template](sprint-template.md)

| Member     | Preparation                           | Sprint 01                           | Sprint 02                           | Sprint 03                           | Current evidence                                                                                                                                                                                                                                                                               | Next action                                                                                                                                                                  |
| ---------- | ------------------------------------- | ----------------------------------- | ----------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nguonhour  | [8 tasks](nguonhour/preparation.md)   | [49 tasks](nguonhour/sprint-01.md)  | [28 tasks](nguonhour/sprint-02.md)  | [18 tasks](nguonhour/sprint-03.md)  | Staff login, logout, profile and guard tested locally.                                                                                                                                                                                                                                         | Review T12.14, then implement T12.15 role authorization.                                                                                                                     |
| Mengkong   | [16 tasks](mengkorng/preparation.md)  | [0 tasks](mengkorng/sprint-01.md)   | [4 tasks](mengkorng/sprint-02.md)   | [10 tasks](mengkorng/sprint-03.md)  | Workspace, app scaffolds and Docker setup present.                                                                                                                                                                                                                                             | Confirm HTTPS on fresh clients (T11.26) and join the shared two-viewer test (T13.90).                                                                                        |
| Sengleang  | [6 tasks](sengleang/preparation.md)   | [31 tasks](sengleang/sprint-01.md)  | [30 tasks](sengleang/sprint-02.md)  | [13 tasks](sengleang/sprint-03.md)  | Auth schema, join-code lifecycle, eligibility, seat allocation and the admission flow (T13.41–T13.45, T13.52) merged in #25; admission_requests, participant_sessions and media_grants merged in #26 (T13.36, T13.38, T13.75), not approved (CR-02); session persistence tests (T12.17) added. | Get a database owner decision on CR-02; T13.53 stays blocked until D02; raise D03 before T13.46–T13.49.                                                                      |
| Sengkea    | [5 tasks](sengkea/preparation.md)     | [31 tasks](sengkea/sprint-01.md)    | [31 tasks](sengkea/sprint-02.md)    | [28 tasks](sengkea/sprint-03.md)    | Sprint 1 interface implementation awaits member evidence.                                                                                                                                                                                                                                      | Start with the staff login screen (T12.20) and connect it to the login API (T12.22).                                                                                         |
| Dyhengmesa | [10 tasks](dyhengmesa/preparation.md) | [11 tasks](dyhengmesa/sprint-01.md) | [35 tasks](dyhengmesa/sprint-02.md) | [16 tasks](dyhengmesa/sprint-03.md) | Media token, broadcast/stream lifecycle, stop and closure APIs implemented; T13.86 (2/2), T11.33 (3/3) and T11.34 (3/3) e2e tests passed locally; Sprint 1 Scrum records (T11.37, T11.40, T14.02) added.                                                                                       | Complete browser capture/playback UI (T13.79, T13.81, T13.82) and run the shared two-viewer and safe-closure test (T13.90) once apps/web screens and T11.26 HTTPS are ready. |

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
| T11.38 | Estimate ready tasks | Estimate the effort for work that is ready to start. Flag dependencies that could change the estimate. | Planned | To confirm |
| T13.90 | Test two viewers and safe closure | Admit two viewers, confirm both receive the teacher’s screen, then end the class and check that both lose access. | Planned | To confirm |
| T14.01 | Run regression and demo | Rerun the main Sprint 1 workflows on the integrated build and demonstrate them. Record the results and any failures. | Planned | To confirm |
| T14.04 | Retrospective | Discuss what helped or slowed the team and agree on one improvement to try next sprint. | Planned | To confirm |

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
