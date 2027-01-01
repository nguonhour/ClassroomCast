# CR-01: Schema change request for the V1.0 UI (roster, attendance and class details)

**Version:** 0.2 · **Prepared:** 6 December 2026 · **Updated:** 27 December 2026 · **Status:** Items 1–5 are approved as [D32](../project-management/decision-log.md) and item 6 as D30. Items 7 and 8 are not approved and not implemented. D32 adds the expected roster and attendance to the D25 inventory.

## Why

The V1.0 UI/UX prototype (https://claude.ai/artifact/BpCm4P45ejr1fAV2tVet58) follows the UI brief decisions MVP-D01–D09. Four of them need data that the 16-entity schema doesn't store:

- MVP-D04 expected roster (manual entry and CSV import)
- MVP-D05 attendance time = the student's first valid join request
- MVP-D06 Present within 15 minutes (exactly 15:00 counts as Present), Late after that, Pending → Absent when the teacher finalises
- MVP-D08 a start without restrictions after a failed check needs a granted permission

The prototype labels the screens that depend on this "Needs schema change · CR-01": UI09, UI20, UI21, UI22 and UI23. This document collects what those screens need.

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

## Decision and progress

| #   | Decision       | Built                                                                                                                                                                      |
| --- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Approved (D32) | Table `expected_roster` and the roster API (T16.18, T16.20–T16.24)                                                                                                         |
| 2   | Approved (D32) | Table `attendance_records` (T16.19), written by matching, finalising and corrections (T16.25–T16.29)                                                                       |
| 3   | Approved (D32) | Columns `attendance_finalised_at` and `attendance_finalised_by`, set when the teacher finalises (T16.28)                                                                   |
| 4   | Approved (D32) | `attendance_records.participant_id`, set by the match API (T16.25)                                                                                                         |
| 5   | Approved (D32) | Column `participants.student_reference`, accepted by the join API; the join form does not send it yet. The database requires `displayName` on new or changed rows (T21.29) |
| 6   | Approved (D30) | Yes. D32 confirms that `openedAt` is the start time                                                                                                                        |
| 7   | Not approved   | No                                                                                                                                                                         |
| 8   | Not approved   | No                                                                                                                                                                         |

D32 also settles four rules:

- The 15-minute window starts when the teacher opens the class.
- A student who asks to join before the class starts counts as Present once admitted.
- Taking a student off the roster takes them out of the attendance list. The roster row and its attendance record are kept.
- Finalising attendance locks the roster. Matches and corrections stay possible (decided 27 December 2026).
