# ClassroomCast
## Sprint 1 Report

Institute of Technology of Cambodia · GIC Department  
CodeHub · Local-network screen sharing and classroom access control

**Version 0.1 · Draft — Pending Verification**  
18 December 2026 · Evidence snapshot 11632ab

### Document control

| Version | Date | Change | Approval |
| --- | --- | --- | --- |
| 0.1 | 18 Dec 2026 | Initial audit and regression evidence | Pending Product Owner review |

Planned window · 30 November–11 December 2026  
Actual closing date · Awaiting confirmation  
Product Owner · Heng Nguonhour, per project brief  
Scrum Master · Hong Dyhengmesa, per team records

## Executive summary

**Recommendation — Hold formal acceptance until the team demonstrates safe closure with two physical viewers.** On 17 December, the integrated build passed 512 automated tests and 81 separate SQL checks. A teacher and one guest exchanged live video on a single host. After explicit closure, both disconnected and the API refused new media grants.

The main unresolved question is what should happen to a live screen when a teacher loses authority. The test guest continued receiving frames after logout, session revocation, account disablement and role removal. The Product Owner should decide when an existing stream must stop.

The original sprint window ended on 11 December. Several integrations landed later. This report separates the original checkpoint from the later build so reviewers can assess both delivery timing and current readiness.

### Contents

| Sections | Topic |
| --- | --- |
| 1–3 | Sprint overview, goal and delivery variance |
| 4–6 | Feature evidence, testing and performance metrics |
| 7–9 | Issues, review and retrospective |
| 10–13 | Improvement actions, unfinished work, Sprint 2 and conclusion |
| A–F | Task matrix, test results, defect register, technical evidence and minutes |

## 1. Sprint overview

The five-member team planned a classroom workflow that could run locally without internet access. The [team tracker](README.md) documents assignments. The following responsibilities describe areas of work and do not establish acceptance.

| Member | Responsibility and review role |
| --- | --- |
| Heng Nguonhour | Product Owner per brief. Prioritizes work and evaluates acceptance evidence. Also contributed backend and integration work. |
| Hong Dyhengmesa | Scrum Master per team records. Facilitates review and retrospective, tracks impediments and contributes media integration. |
| Bun Sengleang | Database, REST APIs, capacity enforcement and admission. |
| Hak Sengkea | Staff and guest interfaces, teacher workflow and waiting-room updates. |
| Chantha Mengkong | Application setup, Docker, HTTPS and DNS. Fresh-client trust remains to be demonstrated. |

The brief supplies ITC, GIC and the Product Owner designation. Confirm the official spelling of Heng Nguonhour, also recorded as Heng Nguon Hour, and the role assignments before submission.

## 2. Sprint goal

The [progress report](sprint-01-report.md) describes a teacher signing in, opening a classroom, admitting account-free guests, sharing a screen and closing the class safely on a local network. The team intended to deliver a usable workflow from login through closure.

**Assessment — Partially demonstrated.** Automated tests cover local admission, live playback and explicit termination. The evidence still lacks simultaneous physical viewers and a trusted LAN demonstration with the internet uplink disconnected. Approval of the original goal remains unconfirmed.

## 3. Planned and actual results

The [11 December record](sprint-01-review-summary.md) documented backend progress and integration gaps. Git shows the staff interface had already merged by then. Guest credentials and teacher role checks were present, while the guest join page was still a placeholder. Later merges supplied classroom lifecycle operations, guest screens, event delivery and playback. The sequence explains the difference between snapshots. The reason for the schedule variance requires team confirmation.

| Work package | Planned IDs | Implemented, verification open | In progress | Blocked | Unknown |
| --- | --- | --- | --- | --- | --- |
| T11 Planning | 4 | 0 | 3 | 0 | 1 |
| T12 Staff | 28 | 28 | 0 | 0 | 0 |
| T13 Classroom and media | 90 | 88 | 0 | 1 | 1 |
| T14 Review | 4 | 1 | 1 | 0 | 2 |
| Total | 126 | 117 | 4 | 1 | 4 |

These are Phase 2 classifications of distinct roadmap IDs. Four shared entries count once. No item had sufficient evidence for formal Done credit. Unknown items cannot be classified as unstarted.

## 4. Feature completion status

| Workflow | Verified behavior | Evidence still needed |
| --- | --- | --- |
| Staff access | Login, role checks, renewal, logout and device isolation | Resolve eight-hour versus 24-hour requirement |
| Classroom | Owner-only access, editing, start, rotation, cancellation and end | Read OPEN after stopping a live share |
| Guest admission | Manual and automatic modes, keyed retries and last-seat races | Pending-request expiry rule and boundary tests |
| Real-time updates | Owner notification, guest decisions, isolation and expiry | Offline LAN reconnect without duplicate seats |
| Screen sharing | Confirmed publication, playback, volume and retry | OS permission denial, fullscreen and two viewers |
| Closure | Failed cleanup stays ENDING. Successful retry reaches ENDED | Two physical guests denied after closing and refreshing |

The [proposed Definition of Done](../project-management/06-definition-of-done.md) requires acceptance evidence, peer review, positive and negative paths, recovery, supported browsers, offline operation where relevant, privacy checks and documentation. Local checks support several conditions. Per-item review records, device evidence and acceptance decisions remain incomplete.

## 5. Testing and quality assurance

The 17 December audit used fresh PostgreSQL, Redis and LiveKit containers on loopback. Disposable fixtures isolated writes from team data. Clock simulation affected the test API only. A synthetic moving screen passed through real LiveKit to Chromium. The tests did not exercise a physical screen picker or prove classroom-scale capacity.

| Test layer | Passed | Failed | Skipped |
| --- | --- | --- | --- |
| Jest backend unit | 164 | 0 | 0 |
| Vitest frontend | 74 | 0 | 0 |
| Jest integration | 241 | 0 | 0 |
| Playwright API | 9 | 0 | 0 |
| Playwright browser | 20 | 0 | 0 |
| Playwright isolated clock and media | 4 | 0 | 0 |
| Total | 512 | 0 | 0 |

**Manual evidence.** Earlier Swagger observations showed successful teacher login, creation without restrictions, listing and details. An unavailable scope initially prevented creation. A PATCH containing scopeId returned 400. The subsequent isolated suite verified authorized scope selection, valid profile creation, persistent edits using permitted fields and cancellation. The original development environment still needs separate confirmation.

## 6. Sprint performance metrics

| Measure | Calculation | Interpretation |
| --- | --- | --- |
| Automated execution | 512 / 512 = 100% | Selected automated cases on the audit build |
| Automated pass rate | 512 / 512 = 100% | Executed automated tests only |
| Checklist coverage | 41 / 45 = 91.1% | Cases with automated evidence at the stated level |
| Formal Done evidence | 0 / 126 = 0% | Documented sign-off coverage. Actual accepted work awaits confirmation. |

Planned and completed points, velocity, actual task completion and resolved defect counts are unavailable. Daily remaining effort was unavailable, so the chart shows task status at audit time.

### Task status chart

Each full block represents about five IDs. Counts are exact. Small categories use a partial block.

```text
Implemented, verification open  ███████████████████████▍ 117
In progress                     ▊                         4
Blocked                         ▏                         1
Unknown                         ▊                         4
Formally Done                                             0
```

## 7. Issues, risks and blockers

Two decisions affect acceptance. Current media continues after authority changes, and the tested session expires after eight hours despite an earlier 24-hour request. Neither behavior failed the existing tests. The team must resolve the intended rules before changing those tests. Appendix C separates observations, decisions and potential risks.

## 8. Sprint Review results

**Pending confirmation.** The Product Owner should compare the demonstrated increment with the goal, record which outcomes are accepted and prioritize remaining work. The Scrum Master should facilitate the meeting and capture blockers. No meeting date, stakeholder feedback, scope change or approval has been assumed. Use Appendix E.

## 9. Sprint Retrospective results

**Pending confirmation.** The audit suggests two topics for discussion. Isolated data made the regression run repeatable. The difference between the original snapshot and later integrations made delivery timing difficult to assess. Ask the team which factors affected delivery and which practices helped. Appendix F records the discussion when available.

## 10. Improvement action plan

All assignments and targets below are proposed. The team still needs to agree on dates.

| ID | Improvement and reason | Proposed lead | Target | Success criterion | Status |
| --- | --- | --- | --- | --- | --- |
| I1 | Verify trusted HTTPS to enable LAN testing | Mengkong | Before demo | Two fresh clients trust the site | Proposed |
| I2 | Demonstrate simultaneous playback and closure | Team | Next review | T13.90 evidence from all three devices | Proposed |
| I3 | Define session duration and authority loss to prevent conflicting expectations | Nguonhour | Before acceptance | Recorded decisions and matching tests | Proposed |
| I4 | Define pending expiry to unblock T13.53 | Sengleang with Product Owner | Before admission retest | Before, at and after expiry tested | Proposed |
| I5 | Record acceptance and dates to reconcile snapshots | Dyhengmesa with owners | Review close | Every reviewed ID links to a decision | Proposed |

## 11. Unfinished work

Return unresolved items to the Product Backlog for prioritization. First address the trust prerequisite T11.26 and the T13.90 demonstration. Resolve T13.53 and the media authority rule. Complete the regression demonstration and acceptance review under T14.01 and T14.03. Confirm T11.37–T11.40 planning evidence and T14.04 minutes. T14.02 has a progress record awaiting review.

Reconcile the proposed admission and participant records in [CR-02](../database/cr-02-admission-requests-and-participant-sessions.md) before relying on join history. Confirm [CR-01](../database/cr-01-roster-and-attendance.md) before adding roster or attendance storage. Do not infer attendance from a display name and a last connection time.

## 12. Sprint 2 preparation

The [Sprint 2 tracker](nguonhour/sprint-02.md) lists 14–25 December, overlapping the later evidence collection. Confirm actual commitments before reporting any transfer.

**Proposed goal.** Let teachers manage admitted participants and verify that classroom restrictions can be restored safely on an authorized test network. Include attendance only after the data model and identity rules are agreed.

Prioritize safe closure and access decisions first. Then test participant controls, approved attendance rules and isolated policy restoration. Require allowed and denied control checks, a failure-and-retry scenario and evidence of restored access. Keep physical capacity evaluation separate. These recommendations await backlog prioritization.

## 13. Conclusion

The integrated build is ready for a supervised demonstration. Automated evidence supports a single guest receiving live video and losing access on explicit closure. The next acceptance decision depends on the physical LAN exercise, agreed session and media rules, and documented owner review. Sprint 2 planning can proceed while those decisions remain visible.

## Appendix A — Sprint 1 task traceability matrix

The [126-row matrix](sprint-01-traceability.md) records the feature, acceptance check, implementation, tests, status and remaining work for each ID. Its Phase 2 evidence labels precede the expanded verification in Appendix B.

## Appendix B — Detailed test results

The [verification record](sprint-01-testing.md) gives the environment, commands, results and manual procedure. D04, E03, E06 and E09 still require observation. T13.90 is an additional team exercise. Record build, date, devices and redacted evidence for each result.

## Appendix C — Defect and decision register

Owners below are proposed contacts. The register is not a count of confirmed software defects.

| ID | Issue and impact | Cause or evidence | Resolution or next check | Contact | Status |
| --- | --- | --- | --- | --- | --- |
| BUG-T13-001 | No selectable scope blocked Swagger creation | No authorized active scope returned. Original cause unconfirmed. | Check grants and active seed data on original host | Sengleang | Retest |
| QA-02 | Existing viewer continues after authority loss | Issuing new grants and closing an existing room are separate operations | Decide when to disconnect and verify that rule | Nguonhour | Decision |
| QA-03 | Staff deadline differs from 24-hour request | Controller uses eight hours. Test expects rejection at minute 481. | Confirm duration and align contract, tests and guidance | Nguonhour | Decision |
| QA-04 | Waiting requests lack an agreed timeout | D02 unresolved | Define expiry and test boundary behavior | Sengleang | Blocked |
| QA-05 | Earlier LiveKit signature error could recur | Fresh credentials passed. Original configuration unverified. | Repeat on intended demo host | Mengkong | Risk |
| QA-06 | Two-viewer playback could differ on LAN | Only one local subscriber tested | Execute T13.90 and attach observations | Team | Risk |

## Appendix D — Technical and Git evidence

| Reference | Evidence |
| --- | --- |
| ac4e0af | 11 December checkpoint. Staff UI #32, role enforcement #33 and guest credentials #29 were already present. |
| dcfc5a7, 57faffa, 6d10140 | Later classroom management, guest interface and lifecycle work |
| 8a0164f, 8d08037 | Real-time integration through #44 and #48 |
| a0860da, 11632ab | Modular backend snapshot and subsequent progress report merge #52 |
| apps/api/src/modules/auth/staff-auth.controller.ts | Session constant at line 62 |
| tests/phase6/classroom.spec.ts | Authority transitions, continuing frames and explicit disconnection |
| tests/e2e/session-management.spec.ts | Live playback and recovery with TEST_LIVEKIT enabled |

## Appendix E — Sprint Review minutes

Meeting date, facilitator, attendees and build · Pending  
Demonstration and evidence links · Pending  
Stakeholder comments and requested changes · Pending  
Product Owner decision by task, goal assessment and backlog changes · Pending  
Follow-up owner, due date and approval · Pending

## Appendix F — Sprint Retrospective minutes

Meeting date, facilitator and participants · Pending  
What helped the team deliver? What delayed integration? Which causes can the team verify?  
Start · Pending team discussion  
Stop · Pending team discussion  
Continue · Pending team discussion  
Agreed experiment, owner, measure and review date · Pending
