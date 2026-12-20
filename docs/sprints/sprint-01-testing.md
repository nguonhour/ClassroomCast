# ClassroomCast Sprint 1 verification record

**Phase 3 · 17 December 2026 · develop at 11632ab · Working evidence for Appendix B**

The integrated build passed 512 automated tests. One teacher and one guest exchanged live media locally. The team later confirmed trusted HTTPS on two fresh devices and simultaneous playback and closure on the LAN. These results describe the audit build, which includes changes after the planned 11 December close. They do not establish delivery by that date or Product Owner acceptance.

## Execution record

The [testing strategy](../testing/testing-strategy.md), [63 proposed criteria](../testing/test-catalogue.md) and [evaluation design](../plan-in-decade/ClassroomCast_Testing_and_Evaluation_Design.pdf) cover a broader product evaluation. The 45 checks below follow the supplied Sprint 1 checklist. [T13.90](README.md) is a separate team exercise. The [task matrix](sprint-01-traceability.md) records the backlog and dates.

Preflight confirmed that API and browser fixtures create, update and delete records. This run used three disposable Docker containers with loopback bindings, no existing project volumes and fresh credentials. PostgreSQL 17 used port 36432, Redis 7 used 36379 and LiveKit v1.13.11 used 36880–36882. The runner supplied DATABASE_URL, REDIS_HOST, REDIS_PORT, LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, STAFF_JWT_SECRET, JOIN_CODE_SECRET and WEB_ORIGIN. Playwright supplied its own server ports and origins. PHASE6_CLOCK_FILE pointed to a private temporary file initialized to zero. No host clock was changed. The runner used pnpm 10.34.9 and separate temporary output directories. All three temporary containers stopped and were removed after testing.

| Run | Command or script | Observed result |
| --- | --- | --- |
| Setup | `pnpm db:migrate:deploy` | Six migrations applied to a fresh database |
| SQL | [constraints.test.sql](../../apps/api/prisma/tests/constraints.test.sql) via psql with ON_ERROR_STOP against that database | 81 success notices, exit 0, transaction rolled back |
| U | `pnpm --filter @classroomcast/api test --runInBand` | 164 passed in 20 Jest suites |
| W | `pnpm --filter @classroomcast/web test` | 74 passed in six Vitest files |
| J | `pnpm --filter @classroomcast/api test:e2e --runInBand` | 241 passed in 20 Jest suites |
| P | `pnpm test:api --reporter=list` | 9 passed in 2.0 s |
| B | `TEST_LIVEKIT=1 pnpm test:e2e --workers=1 --reporter=list` | 20 passed in 28.9 s, including T13.83 and T13.88 |
| F | `pnpm exec playwright test -c tests/phase6/playwright.config.ts --reporter=list` | 4 passed in 8.8 s with the isolated application clock |
| Total | U + W + J + P + B + F | 512 passed, 0 failed, 0 skipped |

SQL notices and migrations are separate from test totals. To repeat the run, provision disposable services first, set the variables above for the runner and its child processes and use a fresh output directory per Playwright suite. Avoid pointing the fixture scripts at a shared database. The [Phase 6 notes](../testing/phase-6-verification.md) describe the media probe. Fresh keys worked here. This does not resolve the earlier signature mismatch on another configuration.

## Checklist results

Passed means an executed assertion covered the stated behavior at the level shown. Not Executed identifies missing end-to-end observations even where related component tests passed. The original audit was automated. The tester later confirmed D04, E03, E06 and E09 manually. One automated test can support several rows.

Evidence references use [J](../../apps/api/test/jest/) followed by the suite name without its .e2e-spec.ts suffix, [W](../../apps/web/src/features/) for component tests, [P](../../tests/api/classroom-management.spec.ts) for numbered HTTP scenarios, [B](../../tests/e2e/) for Chromium tests and [F](../../tests/phase6/classroom.spec.ts) for the isolated clock and media scenarios.

| Test ID | Test scenario | Expected result | Actual result | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| A01 | Teacher login | Teacher profile and session cookies | Profile, role and protected cookies returned | Passed | P 1 |
| A02 | Wrong password | Deny login without a session | Invalid credentials rejected, no session created | Passed | J auth/staff-auth |
| A03 | Signed-out protected route | Redirect to login | React route guard redirected in jsdom | Passed | W auth/auth.test.tsx |
| A04 | Reload after login | Remain authenticated | Session management controls available after reload | Passed | B session-management.spec.ts:141 |
| A05 | Access expires during valid session | Renew once and continue | Missing access cookie triggered one renewal for two requests. Simulated sleep also renewed before creation | Passed | B auth.spec.ts:49, F |
| A06 | Logout | Revoke protected access | Old access cookie rejected | Passed | J auth/staff-auth |
| A07 | Two sessions, logout on one | Other stays valid | Only the presenting session was revoked in HTTP tests | Passed | J auth/staff-auth |
| A08 | Non-teacher operation | Refuse teacher action | Role check denied the operation | Passed | J classroom/classroom-management |
| B01 | Create classroom | Persist valid class | Created with and without a restriction profile | Passed | P 3 |
| B02 | List classrooms | Only owned records | Other teacher’s class and join credentials excluded | Passed | P 4 |
| B03 | View details | Match stored class | Authorized detail returned, missing ID handled | Passed | P 5 |
| B04 | Edit title and capacity | Valid edits persist | Read-back matched, forbidden scope edit rejected | Passed | P 6 |
| B05 | Inactive or unavailable scope | Reject creation | Unavailable scope rejected | Passed | P 2, J classroom/classroom-management |
| B06 | Start class | OPEN without implicit broadcast | Opened once and preserved ownership | Passed | J classroom/classroom-management |
| B07 | Rotate code | Only new code works | Old code stopped working immediately | Passed | J classroom/classroom-code |
| B08 | Cancel before start | ENDED and scope reusable | State persisted and scope returned | Passed | P 7 |
| B09 | Another teacher reads class | Deny access | Ownership check rejected request | Passed | P 5 |
| B10 | End active class | Confirm cleanup before ENDED | Closure disconnected publisher and subscriber | Passed | F, J classroom/classroom-management |
| C01 | Code and display name | Wait in manual mode, admit in automatic mode | Both paths exercised | Passed | J admission/student-join, student-admission |
| C02 | Invalid code | Reject | Unknown and malformed codes classified invalid | Passed | J classroom/classroom-code |
| C03 | Expired code | Reject without saving | Expiry boundary rejected, no pending record saved | Passed | J classroom/classroom-code, admission/pending-request |
| C04 | Approve guest | Enter classroom | Waiting screen advanced on approval | Passed | B session-management.spec.ts APPROVE |
| C05 | Reject guest | Show rejection | Waiting screen showed rejection | Passed | B session-management.spec.ts REJECT |
| C06 | Repeat join | One seat | Ten concurrent copies used one seat | Passed | J admission/student-admission:560 |
| C07 | Lost response, unchanged retry | One request or seat | Stable request key deduplicated both modes. Missing cookie and key prevent recognition | Passed | J admission/student-admission:597–760, W guest/guest-admission.test.tsx:162 |
| C08 | Full class | No extra admission | New guest refused | Passed | J admission/student-join |
| C09 | Concurrent last seat | Only one winner | Approval, automatic and mixed races each awarded one seat | Passed | J admission/last-seat-race |
| C10 | Join ended class | Reject | Join refused after closure | Passed | J classroom/classroom-management |
| D01 | New guest request | Notify owning teacher | Owner received committed change once | Passed | J realtime/socket |
| D02 | Approval event | Update without reload | Guest received approval over Socket.IO | Passed | B APPROVE |
| D03 | Rejection event | Update without reload | Guest received rejection over Socket.IO | Passed | B REJECT |
| D04 | Reconnect with WAN offline | Recover state without duplication | Reconnected with the WAN offline and recovered state without duplicates | Passed | Manual confirmation, T13.90 step 4 |
| D05 | Another class’s events | Isolate membership | Socket scope and guest membership enforced | Passed | J realtime/socket |
| D06 | Connected guest session expires | Close socket | Existing guest connection expired | Passed | J realtime/socket |
| E01 | Publish screen | Live only after confirmation | Component tests required confirmation and handled rejected publication | Passed | W classroom/media-recovery.test.tsx |
| E02 | Cancel browser picker | No publication | Simulated picker cancellation stayed unshared | Passed | W classroom/classroom.test.tsx |
| E03 | Deny OS capture permission | Show actionable recovery steps | Teacher saw recovery instructions after the OS denied screen capture | Passed | Manual confirmation |
| E04 | Guest watches moving video | Decode successive frames | Chromium received more than three frames from a synthetic screen over real LiveKit | Passed | B T13.83 |
| E05 | Change volume | Guest audio responds | Unmuted and set volume to zero, retained across pause | Passed | B T13.83 |
| E06 | Fullscreen | Enter and exit successfully | Student entered and exited fullscreen | Passed | Manual confirmation, T13.90 step 3 |
| E07 | LiveKit unavailable | Surface failure and release capture | Failure path exercised with simulated disruption | Passed | B T13.88, W classroom/media-recovery.test.tsx |
| E08 | Retry playback | Recover stream | Guest playback recovered in retry scenario | Passed | B T13.88 |
| E09 | Stop sharing | Video stops, class stays OPEN | Video stopped, the guest returned to waiting and the class stayed OPEN | Passed | Manual confirmation, B T13.88, T13.90 step 5 |
| E10 | End with active media | Disconnect viewers and deny grants | Publisher and one subscriber disconnected, new tokens refused | Passed | F, J broadcast/media-termination |
| E11 | Cleanup cannot be confirmed | Remain ENDING until resolved | Simulated failure held closure, retry completed it | Passed | J classroom/classroom-management, broadcast/media-termination |
| T13.90 | Two simultaneous viewers and safe closure | Both receive video and lose access at closure | Team confirmed playback and closure with two viewers | Passed | [Team confirmation, Section 10, I2](ClassroomCast_Sprint_1_Report.md#10-improvement-action-plan) |

**Checklist coverage** — All 45 scenarios passed. Automated checks covered 41 and the tester confirmed the remaining four manually. The team also confirmed T13.90 separately from the 45 checklist scenarios. This count cannot establish a manual pass rate, capacity limit or formal sprint completion.

## Manual verification procedure

Use a dedicated QA deployment with disposable teachers, a non-teacher, unused scopes and test classrooms. Record the commit, date, device, OS, browser, tester, expected and actual result per ID. Redact names, cookies, join codes and credentials in screenshots. Keep the test network separate from live classrooms.

1. **Staff access (A01–A08).** Open /teacher in a fresh private window and check the login redirect. Try a wrong password, then sign in at /login as the test teacher. Check /api/auth/me and the cookie flags without copying values. Reload /account/sessions. Open a second independent browser profile and sign in as the same teacher. Let the access interval elapse with the session still valid. Observe renewal and a successful protected request in Network. Log out in one profile and verify only that profile loses access. Try a teacher action as the non-teacher and record the denial.
2. **Classroom (B01–B10).** In /teacher/classes/new create an unrestricted manual class and record its ID. List, open, edit title and capacity and reload. Check a second teacher cannot see or open it. Use the QA API to try an unavailable scope. Cancel the unstarted class and check ENDED and scope availability. Create a fresh class, start it, check OPEN and rotate its code. Try both codes in separate guest profiles. End the class after the guest and media checks.
3. **Admission and events (C01–C10, D01–D06).** At /join enter a nickname and code. Try invalid and expired codes in isolated cases. In manual mode watch the teacher queue, approve one guest and reject another without reloading. Repeat in automatic mode. Submit twice and simulate losing only the first response with a QA proxy. Retry unchanged in the same page and count seats. For the final seat, submit from two fresh profiles simultaneously. A third guest must be refused once full. Check another class receives no event and an expired guest socket closes. Retry after closure.
4. **Media exceptions (E01–E03, E07–E08, E11).** In a separate QA run cancel the picker, then deny screen recording in OS settings. Record the exact guidance and verify no publication. Restore permission and retry. With the QA operator, interrupt only the disposable media service and check the failure message and capture release. Restore service and retry. In a separate closure exercise make cleanup temporarily unavailable. Verify ENDING, denied grants and no false success. Restore service, retry cleanup and confirm ENDED. Never interrupt a shared service.

### T13.90 team demonstration

1. Confirm T11.26 on two fresh guest devices. All three devices must trust the LAN HTTPS address and reach local API, Socket.IO and LiveKit endpoints. Disconnect only the test LAN’s internet uplink while keeping local connectivity. Record any certificate or routing blocker.
2. The teacher opens a manual class with at least two seats. Guests A and B join from different physical devices. Approve both and record two distinct participants.
3. Share a moving clock or animation with test audio. Confirm Live after publication and changing frames on both screens. Change A’s volume and fullscreen mode while B verifies independent playback. Reverse roles.
4. Disconnect A from Wi-Fi, keep B watching, then reconnect A to the LAN. Confirm A recovers, B remains connected and the roster still has two guests.
5. Stop sharing. Confirm both videos stop and the class remains OPEN. Share again and check both viewers recover.
6. End the classroom while sharing. Confirm both viewers disconnect, cleanup is verified and the class reaches ENDED. Refresh both guest pages and retry with the original credentials and code. Neither guest may recover media access.
7. Save redacted observations from all three devices and the final API state. Record any failure with reproduction steps. Return the evidence to Nguonhour for T14.03. A two-viewer run cannot establish 50–150 viewer capacity.

## Original audit findings and follow-up

The [staff controller](../../apps/api/src/modules/auth/staff-auth.controller.ts#L62) still sets an eight-hour session. The requested 24-hour duration is absent from this build. The clock test expects expiry after 481 minutes.

The isolated [authority-change scenario](../../tests/phase6/classroom.spec.ts) observed continuing frames after session expiry, logout, revocation, account disablement and role removal. The API refused fresh publisher grants. Explicit media closure disconnected both peers.

The team subsequently confirmed completion of [I3 and I4](ClassroomCast_Sprint_1_Report.md#10-improvement-action-plan), covering session duration, authority loss and waiting request expiry. The results above describe the original audit build.
