# ClassroomCast
## Sprint 1 Report

Institute of Technology of Cambodia · GIC Department  
CodeHub · Local-network screen sharing and classroom access control

**Version 0.6 · Sprint 1 results and team review**

18 December 2026 · Evidence snapshot 11632ab

### Document control

| Version | Date | Change | Approval |
| --- | --- | --- | --- |
| 0.1 | 18 Dec 2026 | Initial audit and regression evidence | Pending at initial audit |
| 0.2 | 18 Dec 2026 | Recorded approval for all 126 Sprint 1 tasks | Team and Product Owner approval confirmed for all tasks |
| 0.3 | 18 Dec 2026 | Recorded the retrospective results and Sprint 2 improvements | Team approved |
| 0.4 | 18 Dec 2026 | Recorded completion of I1, I2 and I5 | Team confirmation |
| 0.5 | 18 Dec 2026 | Recorded completion of I3 and I4 | Team confirmation |
| 0.6 | 18 Dec 2026 | Clarified audit results, task approval and review records | Editorial revision |

Planned window · 30 November–11 December 2026  
Actual closing date · Unrecorded

Product Owner · Heng Nguonhour, per project brief  
Scrum Master · Hong Dyhengmesa, per team records

## Executive summary

**The team and Product Owner approved all 126 Sprint 1 tasks.** The following results describe the earlier technical audit. On 17 December, the integrated build passed 512 automated tests and 81 separate SQL checks. A teacher and one guest exchanged live video on a single host. After explicit closure, both disconnected and the API refused new media grants.

The team confirmed completion of all five retrospective actions. Section 10 records the results.

The original sprint window ended on 11 December. Several integrations landed later. This report separates the original checkpoint from the later build so reviewers can assess both delivery timing and current readiness.

### Contents

| Sections | Topic |
| --- | --- |
| 1–3 | Sprint overview, goal and delivery variance |
| 4–6 | Feature evidence, testing and performance metrics |
| 7–9 | Issues, review and retrospective |
| 10–12 | Improvement actions, Sprint 2 preparation and conclusion |
| A–F | Task matrix, test results, defect register, technical evidence and review records |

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

**Goal assessment.** The team confirmed that one teacher shared a screen with two guests over trusted HTTPS on the local network and ended the class safely. The team and Product Owner approved all 126 tasks on 18 December. The offline reconnection check passed, but the available records do not establish whether the entire demonstration ran with the internet disconnected.

## 3. Planned and actual results

The [11 December record](sprint-01-review-summary.md) documented backend progress and integration gaps. Git shows the staff interface had already merged by then. Guest credentials and teacher role checks were present, while the guest join page was still a placeholder. Later merges supplied classroom lifecycle operations, guest screens, event delivery and playback. The sequence explains the difference between snapshots. The reason for the schedule variance requires team confirmation.

### Audit snapshot from 17 December

| Work package | Planned IDs | Implemented, verification open | In progress | Blocked | Unknown |
| --- | --- | --- | --- | --- | --- |
| T11 Planning | 4 | 0 | 3 | 0 | 1 |
| T12 Staff | 28 | 28 | 0 | 0 | 0 |
| T13 Classroom and media | 90 | 88 | 0 | 1 | 1 |
| T14 Review | 4 | 1 | 1 | 0 | 2 |
| Total | 126 | 117 | 4 | 1 | 4 |

These are Phase 2 classifications of distinct roadmap IDs. Four shared entries count once. The audit preceded the sign-off recorded in section 8. Unknown items cannot be classified as unstarted.

## 4. Feature completion status

| Workflow | Verified behavior | Evidence missing at the initial audit |
| --- | --- | --- |
| Staff access | Login, role checks, renewal, logout and device isolation | Resolve eight-hour versus 24-hour requirement |
| Classroom | Owner-only access, editing, start, rotation, cancellation and end | Read OPEN after stopping a live share |
| Guest admission | Manual and automatic modes, keyed retries and last-seat races | Pending-request expiry rule and boundary tests |
| Real-time updates | Owner notification, guest decisions, isolation and expiry | Offline LAN reconnect without duplicate seats |
| Screen sharing | Confirmed publication, playback, volume and retry | OS permission denial, fullscreen and two viewers |
| Closure | Failed cleanup stays ENDING. Successful retry reaches ENDED | Two physical guests denied after closing and refreshing |

The [proposed Definition of Done](../project-management/06-definition-of-done.md) requires acceptance evidence, peer review, positive and negative paths, recovery, supported browsers, offline operation where relevant, privacy checks and documentation. Local checks support several conditions. The subsequent approval covers all tasks. Individual review records and device evidence remain incomplete.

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
| Checklist coverage | 45 / 45 = 100% | 41 automated checks and 4 manually confirmed checks |
| Formal Done evidence | 126 / 126 = 100% | Team and Product Owner approval confirmed for all Sprint 1 tasks. See section 8. |

### Task approval over time

| Date | Tasks with recorded approval | Evidence |
| --- | ---: | --- |
| 17 December | 0 of 126 | The audit classified the work in Section 3 before formal approval. |
| 18 December | 126 of 126 | The team and Product Owner approved the full task list in Section 8. |

The project records do not include story points, velocity, daily remaining effort or a verified count of resolved defects.

## 7. Issues, risks and blockers

At the original audit, media continued after authority changes and sessions expired after eight hours. The team subsequently confirmed completion of I3 and I4. Appendix C preserves the original observations.

## 8. Sprint Review results

**Approval recorded on 18 December 2026.** The team and Product Owner approved all 126 tasks in the [Sprint 1 matrix](sprint-01-traceability.md) as Done. This records one decision covering the full task list. The meeting date and actual sprint closing date remain unconfirmed.

## 9. Sprint Retrospective results

**Completed and approved.** The team reviewed the results of Sprint 1. All 512 automated tests passed, and the team and Product Owner approved all 126 tasks. Integration delays, network configuration issues and problems restoring screen sharing after interruptions made testing harder.

For Sprint 2, the team agreed to integrate changes earlier, test across devices and improve setup and recovery documentation. Appendix F records these decisions.

## 10. Improvement action plan

The team confirmed completion of all five actions (5/5).

| ID | Improvement and reason | Proposed lead | Target | Success criterion | Status |
| --- | --- | --- | --- | --- | --- |
| I1 | Verify trusted HTTPS to enable LAN testing | Mengkong | Before demo | Two fresh clients trust the site | Completed |
| I2 | Demonstrate simultaneous playback and closure | Team | Next review | T13.90 evidence from all three devices | Completed |
| I3 | Define session duration and authority loss to prevent conflicting expectations | Nguonhour | Next policy review | Recorded decisions and matching tests | Completed |
| I4 | Define the waiting request timeout for T13.53 | Sengleang with Product Owner | Before admission retest | Before, at and after expiry tested | Completed |
| I5 | Record acceptance and dates to reconcile snapshots | Dyhengmesa with owners | Review close | Every reviewed ID links to a decision | Completed |

## 11. Sprint 2 preparation

The [Sprint 2 tracker](nguonhour/sprint-02.md) lists 16–30 December. This proposed scope overlaps with the final Sprint 1 review.

**Proposed goal.** Let teachers manage admitted participants and verify that classroom restrictions can be restored safely on an authorized test network. Include attendance only after the data model and identity rules are agreed.

The team proposes testing participant controls and classroom restrictions on an isolated network. Each test should check which actions are allowed, which are denied and whether access returns after a failure and retry. Capacity testing remains a separate exercise.

## 12. Conclusion

Sprint 1 delivered teacher sign-in, classroom management, guest admission, real-time updates and screen sharing. The team confirmed that two guests could watch the same broadcast and lost access when the teacher ended the class.

All 512 automated tests and 45 checklist scenarios passed. The team and Product Owner approved all 126 planned tasks, and the team completed all five retrospective actions. Sprint 2 will build on this work with proposed improvements to participant controls and classroom restrictions.

## Appendix A — Sprint 1 task traceability matrix

The [126-row matrix](sprint-01-traceability.md) records the feature, acceptance check, implementation, tests, status and remaining work for each ID. Its Phase 2 evidence labels precede the expanded verification in Appendix B.

## Appendix B — Detailed test results

The [verification record](sprint-01-testing.md) gives the environment, commands, results and manual procedure. The tester confirmed that D04, E03, E06 and E09 passed. The team confirmed the separate T13.90 exercise under I2.

## Appendix C — Defect and decision register

Two items remain open. BUG-T13-001 needs a retest on the original host, and QA-05 remains a configuration risk. The contact column lists proposed leads.

| ID | Issue and impact | Cause or evidence | Resolution or next check | Contact | Status |
| --- | --- | --- | --- | --- | --- |
| BUG-T13-001 | No selectable scope blocked Swagger creation | No authorized active scope returned. Original cause unconfirmed. | Check grants and active seed data on original host | Sengleang | Retest |
| QA-02 | Existing viewer continues after authority loss | Issuing new grants and closing an existing room are separate operations | See I3 | Nguonhour | Closed by team confirmation |
| QA-03 | Staff deadline differs from 24-hour request | Controller uses eight hours. Test expects rejection at minute 481. | See I3 | Nguonhour | Closed by team confirmation |
| QA-04 | Waiting request timeout | D02 was unresolved at the audit | See I4 | Sengleang | Closed by team confirmation |
| QA-05 | Earlier LiveKit signature error could recur | Fresh credentials passed. Original configuration unverified. | Repeat on intended demo host | Mengkong | Risk |
| QA-06 | Two-viewer playback could differ on LAN | Team confirmed playback and closure with two viewers | See I2 and T13.90 | Team | Closed |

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

## Appendix E — Sprint Review record

| Item | Recorded outcome |
| --- | --- |
| Decision recorded | 18 December 2026 |
| Scope approved | The team and Product Owner approved all 126 tasks in the [Sprint 1 matrix](sprint-01-traceability.md). |
| Demonstration | The team confirmed simultaneous playback and safe closure with two guests. See [T13.90](sprint-01-testing.md#t1390-team-demonstration). |
| Follow-up | The team confirmed completion of all five actions in Section 10. Section 11 describes the proposed Sprint 2 scope. |

The review records do not specify the meeting date, facilitator, attendees, demonstration build, stakeholder comments or approved backlog changes.

## Appendix F — Sprint Retrospective minutes

**Completed and approved.** Team approval was recorded on 18 December 2026.

| Topic | Team agreement |
| --- | --- |
| Start | Integrate changes earlier and test the teacher and student workflows on separate devices. |
| Stop | Avoid leaving integration and network checks until the end of the sprint. |
| Continue | Run automated regression tests to check that changes preserve working features. |
| Documentation | Document network setup and the steps to resume screen sharing after an interruption. |

The meeting date, facilitator and attendees were not recorded. All five actions in Section 10 are complete.
