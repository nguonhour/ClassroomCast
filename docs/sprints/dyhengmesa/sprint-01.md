# Sprint 01 — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 11 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

Media token APIs (`T13.76`–`T13.77`), backend broadcast/guest-stream lifecycle APIs (`T13.79`, `T13.81`–`T13.82`), verified SFU stop (`T13.84`), closure revocation (`T13.85`), media termination e2e test (`T13.86`, `2/2` passed locally against Docker PostgreSQL + LiveKit), and Scrum Master Sprint 1 records (`T11.37`, `T11.40`, `T14.02`) are evidenced. Next: wire browser capture/playback UI for `T13.79`/`T13.81`/`T13.82` and run the shared two-viewer & safe-closure test (`T13.90`) once `apps/web` screens and `T11.26` HTTPS are ready.

## Sprint planning

Prerequisite from the roadmap — Design baseline for selected work.

| Task   | Deliverable                     | Size / priority | Status      | Evidence                                                                                     |
| ------ | ------------------------------- | --------------- | ----------- | -------------------------------------------------------------------------------------------- |
| T11.37 | Confirm sprint goal             | M / Must        | Implemented | [aafd7d6](https://github.com/nguonhour/ClassroomCast/commit/aafd7d6) · pending team sign-off |
| T11.40 | Update backlog and dependencies | M / Must        | Implemented | [aac3665](https://github.com/nguonhour/ClassroomCast/commit/aac3665)                         |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task   | Deliverable                                  | Size / priority | Status         | Evidence                                                                                                                                   |
| ------ | -------------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| T13.76 | Implement publish token API                  | M / Must        | Implemented    | [0fcdaf0](https://github.com/nguonhour/ClassroomCast/commit/0fcdaf0), [00f4891](https://github.com/nguonhour/ClassroomCast/commit/00f4891) |
| T13.77 | Implement subscribe token API                | M / Must        | Implemented    | [3b0beb1](https://github.com/nguonhour/ClassroomCast/commit/3b0beb1)                                                                       |
| T13.79 | Implement screen capture                     | M / Must        | In progress    | Backend lifecycle [abe7793](https://github.com/nguonhour/ClassroomCast/commit/abe7793) · browser capture UI pending                        |
| T13.81 | Publish screen                               | M / Must        | In progress    | Backend LiveKit verification [0960bda](https://github.com/nguonhour/ClassroomCast/commit/0960bda) · browser publish UI pending             |
| T13.82 | Subscribe guest                              | M / Must        | In progress    | Backend stream endpoints [ff66e8e](https://github.com/nguonhour/ClassroomCast/commit/ff66e8e) · browser playback UI pending                |
| T13.84 | Stop broadcast                               | M / Must        | Implemented    | [bf92d66](https://github.com/nguonhour/ClassroomCast/commit/bf92d66)                                                                       |
| T13.85 | Revoke grants and terminate media at closure | M / Must        | Implemented    | [2b43423](https://github.com/nguonhour/ClassroomCast/commit/2b43423) · 15 unit suites / 149 tests passed                                   |
| T13.86 | Verify media termination                     | M / Must        | Tested locally | [765ce35](https://github.com/nguonhour/ClassroomCast/commit/765ce35) · `2/2` e2e tests passed locally (PostgreSQL + LiveKit, `0.622 s`)    |

## Review

Prerequisite from the roadmap — Sprint 1 integrated build.

| Task   | Deliverable                           | Size / priority | Status      | Evidence                                                   |
| ------ | ------------------------------------- | --------------- | ----------- | ---------------------------------------------------------- |
| T14.02 | Record completed and incomplete tasks | S / Must        | Implemented | [Sprint 01 review summary](../sprint-01-review-summary.md) |

## Review and carry-over

- **Test results:** API media unit suites (`15 suites`, `149 tests`) passed; `T13.86` integration test (`apps/api/test/media-termination.e2e-spec.ts`) passed `2/2` against local Docker PostgreSQL + LiveKit (`0.622 s`).
- **Blockers / open decisions:** Browser screen capture and two-viewer LAN testing (`T13.79`, `T13.81`, `T13.82`, `T13.90`) wait on Sprint 1 frontend UI (`apps/web`) and `T11.26` fresh-client HTTPS trust. Formal `Done` acceptance for `T13.84`–`T13.86` also tracks `D08`/`D23` confirmation and Sprint Review (`T14.01`, `T14.03`).
- **Carry-over to Sprint 02:** Browser-side `T13.79`, `T13.81`, `T13.82`, plus shared `T11.38`, `T13.90`, `T14.01`, `T14.04`. See full team breakdown in [Sprint 01 review summary](../sprint-01-review-summary.md).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
