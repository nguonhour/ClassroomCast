# Sprint 01 Goal and Deliverables Confirmation (T11.37)

**Task:** `T11.37` — Confirm sprint goal  
**Facilitator:** HONG DYHENGMESA (Scrum Master)  
**Sprint window:** 30 November–11 December 2026  
**Status:** Drafted for team confirmation — individual member sign-off and Product Owner acceptance remain pending until explicitly recorded below.

## 1. Sprint 01 Goal

> **Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.**

### Product Goal contribution

Establish the first working local-network vertical slice of ClassroomCast without internet dependency: an authenticated teacher opens a classroom, admits students into seats, broadcasts screen media through the local LiveKit SFU, and closes the classroom with verified media termination.

## 2. Expected Deliverables by Member

Assignments follow the canonical [member sprint tracker](README.md) and each member's Sprint 01 sheet.

| Member         | Role in Sprint 01                                      | Expected Sprint 01 deliverables                                                                                                                                                                                                                                                                                                         | Tracker                              |
| -------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **Nguonhour**  | Representative, backend auth, guest UI & integration   | Staff login/logout/profile/guard (`T12.06`–`T12.19`), classroom lifecycle APIs (`T13.04`–`T13.19`), primary owner confirmation (`T11.39`), student join and playback UI, end-to-end integration                                                                                                                                         | [Sprint 01](nguonhour/sprint-01.md)  |
| **Sengleang**  | Database, REST APIs, admission & attendance            | Auth schema & session persistence (`T12.01`–`T12.05`, `T12.17`), classroom & join-code lifecycle, eligibility, atomic seat allocation (`T13.41`), admission request/approve/reject APIs (`T13.42`–`T13.45`, `T13.52`–`T13.53`), participant & media grant tables (`T13.36`, `T13.38`, `T13.75`)                                         | [Sprint 01](sengleang/sprint-01.md)  |
| **Sengkea**    | Teacher & administrator UI/UX                          | Staff login page, validation, auth state, protected routes, logout (`T12.20`–`T12.26`), teacher classroom & joining-information UI                                                                                                                                                                                                      | [Sprint 01](sengkea/sprint-01.md)    |
| **Dyhengmesa** | Policy service, media integration & Scrum facilitation | Sprint goal confirmation (`T11.37`), backlog & dependency update (`T11.40`), publish & subscribe LiveKit token APIs (`T13.76`–`T13.77`), screen capture/publish/subscribe flow (`T13.79`, `T13.81`–`T13.82`), verified broadcast stop (`T13.84`), media revocation & closure (`T13.85`–`T13.86`), Sprint 1 completion record (`T14.02`) | [Sprint 01](dyhengmesa/sprint-01.md) |
| **Mengkong**   | Infrastructure, HTTPS & DNS                            | Shared Sprint 01 verification support only (local Docker/LiveKit readiness, fresh-client HTTPS check `T11.26` carry-over, two-viewer test `T13.90`)                                                                                                                                                                                     | [Sprint 01](mengkorng/sprint-01.md)  |

## 3. Shared Sprint 01 Commitments

Tracked in [Shared sprint-01](README.md#shared-sprint-01):

| Task     | Shared deliverable                | Expected evidence                                                                            |
| -------- | --------------------------------- | -------------------------------------------------------------------------------------------- |
| `T11.38` | Estimate ready tasks              | Team effort estimates recorded for ready Sprint 1 items                                      |
| `T13.90` | Test two viewers and safe closure | One teacher publisher + two admitted student viewers on local SFU; verified stop and closure |
| `T14.01` | Run regression and demo           | Sprint 1 integrated build demo and regression checklist result                               |
| `T14.04` | Retrospective                     | Agreed improvement action, owner, and review check for Sprint 2                              |

## 4. Sprint 01 Exit Criteria

Sprint 01 is ready for Sprint Review (`T14.01`) when the integrated local build demonstrates:

1. **Staff authentication:** Teacher logs in against local PostgreSQL (`auth_sessions`) and accesses protected endpoints/routes; unauthenticated or unauthorized requests are rejected.
2. **Classroom & guest admission:** Teacher creates an open classroom with an active join code; students request entry and are admitted/rejected within seat limits; invalid or closed codes fail.
3. **Basic local broadcast:** Admitted students subscribe to the teacher's screen broadcast through the local LiveKit SFU (`T13.90` with two viewers), with no internet/CDN calls.
4. **Safe closure:** Stopping broadcast (`T13.84`) and closing the classroom (`T13.85`–`T13.86`) revokes media grants, terminates the LiveKit room, and blocks new token issuance; failed termination remains visibly `UNRESOLVED`.

### Known Decision Gates Flagged at Planning

The following unresolved items must not be decided silently in code and require owner resolution where they block Sprint 01 tasks:

- **`CR-02`** — Database owner approval for `admission_requests`, `participant_sessions`, and `media_grants` (`T13.36`, `T13.38`, `T13.75`).
- **`D02`** — Admission request expiry timeout (blocks `T13.53`).
- **`D03`** — Student identity model for pending credential and admitted-session exchange (blocks `T13.46`–`T13.48`).

See the [decision log](../project-management/decision-log.md) and [open questions](../project-management/open-questions.md) for canonical status.

## 5. Team Agreement Sign-Off

Per repository governance, this goal record is **not** marked Done until reviewed and confirmed by the team.

| Member           | Role                           | Agreement status | Date       | Notes                                        |
| ---------------- | ------------------------------ | ---------------- | ---------- | -------------------------------------------- |
| Heng Nguon Hour  | Representative / Product Owner | Pending          | —          | —                                            |
| Bun Sengleang    | Backend & Database             | Pending          | —          | —                                            |
| Hak Sengkea      | Frontend & UI/UX               | Pending          | —          | —                                            |
| Chantha Mengkong | DevOps & Network               | Pending          | —          | —                                            |
| Hong Dyhengmesa  | Scrum Master & Media/Policy    | Drafted          | 2026-12-11 | Prepared Sprint 1 goal & deliverables record |

---

References: [Team tracker](README.md) · [Sprint planning](../project-management/04-sprint-planning.md) · [Meeting and review template](../project-management/07-meeting-and-review-template.md) · [Definition of Done](../project-management/06-definition-of-done.md)
