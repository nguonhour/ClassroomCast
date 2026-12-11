# Sprint 01 Completed, Incomplete, and Blocked Tasks (T14.02)

**Task:** `T14.02` — Record completed and incomplete tasks  
**Facilitator:** HONG DYHENGMESA (Scrum Master)  
**Sprint window:** 30 November–11 December 2026  
**Snapshot date:** 11 December 2026  
**Status:** Working Sprint 1 completion record — formal `Done` status still requires Sprint Review (`T14.01`), acceptance evidence review (`T14.03`), and owner sign-off per the [member sprint tracker](README.md).

## 1. Executive Summary

- **Formally `Done` (reviewed and owner-accepted):** `0` tasks — Sprint 1 Review (`T14.01`) and acceptance review (`T14.03`) have not yet been held.
- **Backend foundations evidenced (`Implemented` / `Test added` / `Tested locally`):** Staff authentication schema and core APIs, classroom/join-code/admission schema and core seat/approval APIs, and backend LiveKit media tokens, broadcast lifecycle, verified stop, closure revocation, and termination integration test (`T13.86`).
- **Primary Sprint 1 gap:** Frontend UI tasks (`T12.20`–`T12.28`, `T13.20`–`T13.35`, `T13.54`–`T13.66`, `T13.80`, `T13.83`), classroom lifecycle REST endpoints (`T13.04`–`T13.19`), realtime Socket.IO events (`T13.67`–`T13.73`), and trusted LAN HTTPS (`T11.26`) are not yet integrated, so the shared two-viewer & safe-closure demo (`T13.90`) carries over to Sprint 02.

## 2. Evidenced Tasks (Implemented / Test Added / Tested Locally)

| Member         | Task IDs                                                                                                | Current status | Evidence & verification notes                                                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Nguonhour**  | `T12.06`–`T12.14`, `T12.18`                                                                             | Tested locally | Staff auth e2e suite (`7 passed locally`); `T12.14` guard verified with `7 Jest` + `1 Chromium` test ([tracker](nguonhour/sprint-01.md))                                                                    |
| **Sengleang**  | `T12.01`–`T12.05`, `T13.01`–`T13.03`, `T13.10`–`T13.12`, `T13.16`, `T13.36`–`T13.40`, `T13.74`–`T13.75` | Implemented    | Schema migrations, seed roles, join-code lifecycle, eligibility, and admission/media tables merged in `#25`/`#26` (`T13.36`, `T13.38`, `T13.75` await `CR-02` decision) ([tracker](sengleang/sprint-01.md)) |
| **Sengleang**  | `T12.17`, `T13.41`–`T13.45`, `T13.52`                                                                   | Test added     | Session persistence (`13804ac`), atomic seat allocation, auto/manual admission, approve/reject, and last-seat race tests ([tracker](sengleang/sprint-01.md))                                                |
| **Dyhengmesa** | `T11.37`, `T11.40`, `T14.02`                                                                            | Implemented    | Sprint 1 goal (`aafd7d6`), backlog & dependencies (`aac3665`), and completion record (this file); team sign-off pending ([tracker](dyhengmesa/sprint-01.md))                                                |
| **Dyhengmesa** | `T13.76`, `T13.77`, `T13.84`, `T13.85`                                                                  | Implemented    | LiveKit publish/subscribe token APIs (`0fcdaf0`, `3b0beb1`), verified SFU stop (`bf92d66`), and closure revocation/room termination (`2b43423`); unit suites passed (`15 suites`, `149 tests`)              |
| **Dyhengmesa** | `T13.86`                                                                                                | Tested locally | Media termination e2e test (`765ce35`) passed `2/2` locally against Docker PostgreSQL + LiveKit (`0.622 s`)                                                                                                 |

### Preparation Feasibility Evidence Recorded During Sprint 01

| Member         | Task IDs           | Current status | Evidence                                                                                                                                                                                      |
| -------------- | ------------------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dyhengmesa** | `T11.33`, `T11.34` | Tested locally | DNS policy baseline snapshot (`14d0d96`, `3/3` PostgreSQL e2e passed) and isolated restriction & restore (`ffa43b8`, `3/3` PostgreSQL e2e passed) ([prep tracker](dyhengmesa/preparation.md)) |

## 3. Partially Completed Tasks (Backend Ready, Browser/UI Pending)

| Member         | Task IDs                     | Current status | Completed part                                                                                                                                                                          | Remaining work (carry-over to Sprint 02)                                                                                                                                      |
| -------------- | ---------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dyhengmesa** | `T13.79`, `T13.81`, `T13.82` | In progress    | Backend broadcast lifecycle (`abe7793`), LiveKit publication verification (`0960bda`), and admitted student stream connect/disconnect/status APIs (`ff66e8e`) implemented & unit-tested | Browser `getDisplayMedia` capture, LiveKit client publisher/subscriber wiring in `apps/web`, and live two-viewer verification (`T13.90`) once UI and `T11.26` HTTPS are ready |

## 4. Blocked Tasks and Open Decisions

| Task IDs                     | Owner               | Blocker / dependency                                                                                       | Required action                                                                    |
| ---------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `T13.53`                     | Sengleang           | **`D02`** — Admission request expiry timeout not confirmed                                                 | Obtain `D02` decision from client/supervisor + pilot teacher                       |
| `T13.46`–`T13.49`            | Sengleang           | **`D03`** — Student identity model not confirmed                                                           | Raise and confirm `D03` before pending credential & admitted-session exchange      |
| `T13.36`, `T13.38`, `T13.75` | Sengleang           | **`CR-02`** — Schema change request awaiting database owner approval                                       | Record database owner decision on `CR-02`                                          |
| `T12.15`, `T12.19`           | Nguonhour           | **`D01`** — Predefined role codes and RBAC policy pending                                                  | Confirm role codes and implement role guard + unauthorized-role tests              |
| `T13.79`, `T13.81`, `T13.90` | Dyhengmesa / Shared | **`T11.26`** (Prep) — Trusted local HTTPS on fresh LAN clients not confirmed                               | Confirm HTTPS trust on fresh clients (Mengkong) before LAN browser capture demo    |
| `T13.84`–`T13.86`            | Dyhengmesa          | **`D08` / `D23`** — Pause/audio semantics and SFU revocation verification contract pending formal sign-off | Confirm `D08`/`D23` before promoting from `Implemented`/`Tested locally` to `Done` |

## 5. Incomplete / Planned Tasks (Proposed Carry-Over to Sprint 02)

Per [docs/sprints/README.md](README.md), incomplete items are listed by task ID and destination sprint rather than counted as Done.

| Member           | Incomplete Sprint 01 task IDs                                                                                                                                                                                      |       Count | Proposed destination | Notes / priority                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------: | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Nguonhour**    | `T11.39`, `T12.15`–`T12.16`, `T12.19`, `T13.04`–`T13.09`, `T13.13`–`T13.15`, `T13.17`–`T13.19`, `T13.50`–`T13.51`, `T13.54`–`T13.62`, `T13.66`–`T13.71`, `T13.73`, `T13.78`, `T13.83`, `T13.88`–`T13.89`, `T14.03` |          39 | Sprint 02            | Prioritize `T12.15` role guard, classroom lifecycle APIs (`T13.04`–`T13.15`), guest join/player UI (`T13.54`–`T13.62`, `T13.83`), plus auth follow-ups flagged in `T12.17` |
| **Sengleang**    | `T13.46`–`T13.49`, `T13.53`                                                                                                                                                                                        |           5 | Sprint 02            | Dependent on `D03` (`T13.46`–`T13.49`) and `D02` (`T13.53`)                                                                                                                |
| **Sengkea**      | `T12.20`–`T12.28`, `T13.20`–`T13.35`, `T13.63`–`T13.65`, `T13.72`, `T13.80`, `T13.87`                                                                                                                              |          31 | Sprint 02            | Prioritize staff login (`T12.20`–`T12.26`), teacher create/start classroom UI (`T13.20`–`T13.34`), and approval controls (`T13.63`–`T13.65`)                               |
| **Dyhengmesa**   | `T13.79` (browser UI), `T13.81` (browser UI), `T13.82` (browser UI)                                                                                                                                                | 3 (partial) | Sprint 02            | Backend endpoints done; wire browser LiveKit capture/publish/subscribe once `apps/web` screens and `T11.26` HTTPS are ready                                                |
| **Shared (All)** | `T11.38`, `T13.90`, `T14.01`, `T14.04`                                                                                                                                                                             |           4 | Sprint 02            | Run `T13.90` two-viewer & safe-closure test once UI + classroom APIs + `T11.26` are connected, then complete `T14.01` demo & `T14.04` retrospective                        |

## 6. Review Sign-Off

| Check                                 | Status  | Notes                                                            |
| ------------------------------------- | ------- | ---------------------------------------------------------------- |
| Sprint 1 demo & regression (`T14.01`) | Pending | Awaits integrated frontend + classroom lifecycle APIs + `T13.90` |
| Acceptance evidence review (`T14.03`) | Pending | Owner: Nguonhour                                                 |
| Sprint 1 retrospective (`T14.04`)     | Pending | Owner: Shared (facilitated by Dyhengmesa)                        |

---

References: [Team tracker](README.md) · [Decision log](../project-management/decision-log.md) · [Open questions](../project-management/open-questions.md) · [Meeting and review template](../project-management/07-meeting-and-review-template.md)
