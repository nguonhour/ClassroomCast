# CR-01: Schema change request for the V1.0 UI (roster, attendance and class details)

**Version:** 0.1 · **Prepared:** 6 December 2026 · **Status:** Proposed for database review. Item 6 is approved and implemented as D30 except the start time; all other items are not approved and not implemented. It conflicts with D25, which leaves expected rosters and attendance out of the MVP.

## Why

The V1.0 UI/UX prototype (https://claude.ai/artifact/BpCm4P45ejr1fAV2tVet58) follows the UI brief decisions MVP-D01–D09. Four of them need data that the 16-entity schema doesn't store:

- MVP-D04 expected roster (manual entry and CSV import)
- MVP-D05 attendance time = the student's first valid join request
- MVP-D06 Present within 15 minutes (exactly 15:00 counts as Present), Late after that, Pending → Absent when the teacher finalises
- MVP-D08 a start without restrictions after a failed check needs a granted permission

The prototype labels the screens that depend on this "Needs schema change · CR-01": UI09, UI20, UI21, UI22 and UI23. It doesn't add tables. This document collects what those screens need so the team can decide.

## Requested changes

| #   | Change                                                                                                                                                                                                                        | Used by                      | Notes                                                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **ExpectedRoster** entry per `ClassroomSession`: name, optional student reference (format `ABC-123`), how it was added (manual or CSV), created by, created at                                                                | UI20, UI21                   | References are unique within one class. CSV import with "add new" or "replace list".                                                            |
| 2   | **AttendanceRecord** per roster entry: matched `Participant` (nullable), first valid request time, automatic status (`PRESENT`, `LATE`, `PENDING`, `ABSENT`), corrected status, correction reason, corrected by, corrected at | UI09, UI22, UI23             | The first valid request time can come from `Participant.requestedAt` (already in v0.2). Keep the automatic and corrected statuses side by side. |
| 3   | **Finalised at / by** on `ClassroomSession` (or on a per-class attendance summary)                                                                                                                                            | UI09, UI14, UI23             | Finalising turns every `PENDING` into `ABSENT`. Corrections stay possible afterwards, each with a reason.                                       |
| 4   | **Manual match** of a joiner who isn't on the roster to a roster entry                                                                                                                                                        | UI09                         | Guests type their own name, so names can differ from the roster.                                                                                |
| 5   | **Participant**: make `displayName` required (MVP-D02), and add an optional, unverified `studentReference` used only for roster matching                                                                                      | UI12, UI12m                  | v0.2 deliberately excludes `claimedStudentId`. This asks the team to revisit that for matching only. It is never an identity proof.             |
| 6   | **ClassroomSession**: `title`, optional `description`, `capacity` (1–150), scope link, and the start time that sets the 15-minute window (`openedAt` may already serve)                                                       | UI03, UI04, UI05, UI18, UI19 | **Approved as D30 (8 Dec 2026)**: title, description, capacity and scope link are in the schema; the start time is not.                         |
| 7   | **Staff permission** "may start a class without restrictions after a failed check"                                                                                                                                            | UI05, UI26/27                | MVP-D08: only after the kit has been put back and verified, with a reason, and audited. Could be a role permission rather than a field.         |
| 8   | **Profile approval per scope and version**: which `PolicyVersion` is approved for which `EnforcementScope`, plus a newer version waiting for approval                                                                         | UI11, UI16b, UI30, UI10      | SYS writes versions. NET approves a version for a kit.                                                                                          |

## Rules the data must support

- Attendance time is the first valid join request (correct code, class open), not the approval time.
- On time means at or before start + 15:00, inclusive.
- Pending stays Pending until the teacher finalises. It never becomes Absent automatically while the class is open.
- Removing a student from the class doesn't remove their attendance record.
- Every correction, finalisation and override is written to `AuditEvent`.
- No browsing history, screen recording or student account is stored.

## Decision needed

Approve, change or reject each row. If rows 1–4 are rejected, the UI09 and UI20–UI23 screens drop out of V1.0. The UI then shows only who joined and when, from `Participant`.
