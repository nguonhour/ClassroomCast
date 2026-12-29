# Live classroom connectivity test — 29 December 2026

**Result: PASS for every tested function.** A teacher on a laptop started a restricted classroom. A student on an iPhone joined over the same Wi-Fi, received the teacher's shared screen and audio, and could not open the restricted site. The teacher then blocked the student and ended the class, and the site was reachable again.

This is one development run with one student device. It does not mark any task as Done, which needs review and owner acceptance ([tracker rules](../../README.md#updating-progress)). It follows the earlier [restricted-classroom lifecycle test](../classroom-live-lifecycle-2026-12-29/README.md) (`LIVE-CLASSROOM-LIFECYCLE-01`) on the same day, which covered the affected-client probe. The formal [D04 LAN acceptance procedure](../../../testing/d04-teacher-start-lan-test.md) `LIVE-D04-START-01` has still not been run.

## Test record

| Field           | Value                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Test ID         | LIVE-CLASSROOM-CONNECTIVITY-01                                                                                                                                                                                                                                                       |
| Tasks exercised | T16.85 local classroom paths, T17.07 local connectivity, T16.96 restricted Start, T16.97 End with restoration                                                                                                                                                                        |
| Date            | 29 December 2026, local time (UTC+7). Class created about 14:19, student's join request 14:20, class started and student admitted 14:22.                                                                                                                                             |
| Build           | `feat/adguard-classroom-integration` at `795b672` **plus uncommitted working-tree changes**, including the D04 (B2) teacher Start, the probe fetch fix, and a temporary local override of the restricted-Start approval constant (see [Build notes](#build-notes)).                  |
| Environment     | ClassroomCast development environment on a home Wi-Fi network. Teacher: laptop browser at `https://classroomcast.test`. Student: iPhone browser at `https://classroomcast.test`. Both on the same Wi-Fi. AdGuard Home `v1.0.2` as the DNS server. Device addresses are not recorded. |
| Scope           | `AdGuard development network (shared single target)`                                                                                                                                                                                                                                 |
| Profile         | `AdGuard integration test (example.com)`                                                                                                                                                                                                                                             |
| Tester          | Mengkong                                                                                                                                                                                                                                                                             |
| Reviewer        | Not yet reviewed                                                                                                                                                                                                                                                                     |
| Defects         | None in the tested functions                                                                                                                                                                                                                                                         |

### Classroom

| Item              | Value                                  |
| ----------------- | -------------------------------------- |
| Classroom         | `sprint 02 connectivity test`          |
| Classroom session | `536f9db6-3619-4fe4-bd62-495fa65a0b28` |
| Joining           | Code only — automatic                  |
| Seats             | 45                                     |
| Student           | Kong (guest, one iPhone)               |

## Sequence

1. The teacher created the class. It started in CREATED, with `Not sharing` and `No restrictions` shown ([01](01-teacher-class-created.png)).
2. The student opened `https://classroomcast.test` on the iPhone, entered the class code and waited for the teacher to start.
3. The teacher started the class. The live class page showed `Class open` and `Restrictions verified`, with Kong waiting to be let in ([02](02-teacher-live-class-open-restrictions-verified.png)).
4. Kong was admitted and entered the class. The participants page showed Kong `In class`, `Connected`, video access `Receiving` ([03](03-teacher-participants-kong-connected.png)).
5. The teacher shared the screen with microphone audio. The student confirmed seeing the screen and hearing the teacher.
6. On the iPhone, `example.com` could not be opened while the restrictions were active.
7. The teacher selected **Block** for Kong, and the iPhone showed the Blocked page.
8. The teacher ended the class. After that, the iPhone could open `example.com` again.

## Results

| Test                       | Result | Evidence                                                                                                                                                     |
| -------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Restricted classroom Start | PASS   | Teacher dashboard showed OPEN and Restrictions verified ([02](02-teacher-live-class-open-restrictions-verified.png))                                         |
| Student joining            | PASS   | iPhone entered waiting state and later joined ([02](02-teacher-live-class-open-restrictions-verified.png), [03](03-teacher-participants-kong-connected.png)) |
| Student connectivity       | PASS   | Participant dashboard showed Connected ([03](03-teacher-participants-kong-connected.png))                                                                    |
| Screen sharing             | PASS   | Student confirmed shared screen was visible                                                                                                                  |
| Teacher microphone/audio   | PASS   | Student confirmed teacher audio was audible                                                                                                                  |
| Website restriction        | PASS   | iPhone could not access example.com while restrictions were active                                                                                           |
| Participant management     | PASS   | Teacher could view the admitted participant ([03](03-teacher-participants-kong-connected.png))                                                               |
| Block participant          | PASS   | After teacher selected Block, iPhone displayed the Blocked page                                                                                              |
| Classroom End              | PASS   | Teacher ended the classroom                                                                                                                                  |
| Network restoration        | PASS   | Student could access example.com after classroom ended                                                                                                       |

The rows without a file link were observed during the test and have no saved artefact.

## Evidence

All screenshots are original, unedited captures from the teacher laptop.

| File                                                                                                         | Shows                                                                                                       | SHA-256                                                            |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [01-teacher-class-created.png](01-teacher-class-created.png)                                                 | Class page before Start: `Created — not started`, `Not sharing`, `No restrictions`, 0 / 45 in class (14:19) | `86027e2126d2fe6c2ccc0459096d09afaef2a5aa74413d44780d7caa2d448cea` |
| [02-teacher-live-class-open-restrictions-verified.png](02-teacher-live-class-open-restrictions-verified.png) | Live class: `Class open`, `Restrictions verified`, started 14:22, Kong waiting (asked to join 14:20)        | `45fa5603d605ccf8fbdfd6769a7315ea4877cddb96e432367c3d18483df6cc60` |
| [03-teacher-participants-kong-connected.png](03-teacher-participants-kong-connected.png)                     | Participants: Kong `In class`, `Connected`, let in 14:22, video access `Receiving`; 0 blocked               | `a382b85e569eafc1fdfa376064466566cb360535d26656e54d6418749e27503a` |

**Not saved as files.** These were observed only:

- The iPhone's waiting, in-class and Blocked pages.
- The shared screen and teacher audio as received on the iPhone.
- `example.com` failing on the iPhone during the class and opening again after End.
- The teacher's End result and network restore status.

**Left out.** A screenshot of the create-class form (it shows the scope's LAN subnet) and a near-duplicate of screenshot 03.

The join code shown in screenshots 01 and 02 belonged to this class and closed when it ended. No credentials, cookies, tokens, private keys or device addresses appear in this record or the screenshots.

## Build notes

- **Restricted Start was enabled only by a temporary local override.** For this test, `apps/api/src/modules/classroom/restricted-start-approval.ts` was set to `useValue: true` in the working tree. The reviewed value is `false` until the decision log records supervisor and NET confirmation of D04 S0 and S6 and NET's acknowledgement of the global AdGuard effect ([decision log](../../../project-management/decision-log.md)). It was restored to `false` after the test and was never committed. This run is not evidence of that approval.
- The affected-client probe was not run in this test.

## Limitations

- **Shared AdGuard target; no isolation.** The `example.com` block applied to every device using this AdGuard instance while the class was open. This test does not show network isolation.
- **Media direction.** Only one-way teacher-to-student screen sharing and teacher microphone audio were tested. Two-way video or audio calling was not tested.
- **Classroom controls.** Tested: admit, the participant list, Block and End. Not tested: Remove, Reject, Replace code, stopping and restarting sharing, the projector view, a blocked student trying to reconnect, and Cancel.
- **One student device.** One iPhone, one browser, on a home Wi-Fi network. No other phones, browsers or laptops, and nothing near the planned 50–150 students.
- **Restoration was checked from the student device only.** No AdGuard rules, DNS queries or database records were read to confirm it, and the restore status shown on the teacher's screen was not saved.
- **Name resolution while restricted** is shown only by the iPhone loading `https://classroomcast.test` and staying connected. No DNS capture was made.
- **Success path only.** Failed or uncertain APPLY, verification failure, restore failure and recovery were not tested.
- **Uncommitted build.** The run used working-tree changes on a branch that is not pushed. A repeat on a committed build is needed.
