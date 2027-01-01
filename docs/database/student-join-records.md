# What the database records when a student joins a class

**Prepared:** 11 December 2026 · **Status:** Maintained. Describes the code on `develop` plus branch `feat/t13-46-49-student-credential` (T13.46–T13.49), which is not merged yet. Describing it here does not approve it: student identity (D03) is still pending and every choice it covers is marked `TODO(D03)` in the code.

## Summary

A student has no account and no role. Everything the server keeps about a student is **one row in `participants`**, which is updated as the student moves through the class. Nothing else is written for the student: no audit event, no join history and no per-connection record.

A student is recognised by two browser cookies, not by a login:

| Cookie            | What it holds                                                                       | Stored in the database?                                        |
| ----------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `student_pending` | A random 32-byte secret, created on the first join. Lasts until the browser closes. | No. Only a classroom-scoped HMAC of it (`identity_reference`). |
| `student_session` | A signed token for one admitted participant in one class. Lasts 15 minutes.         | No.                                                            |

Both cookies are Secure, HttpOnly, SameSite=Strict and sent only to `/api/sessions`.

## Step by step

The QR code is not built yet (US-T08, US-S01). Once it is, it opens the join page, which sends the class code and the student's name to the API. The steps below start from that request.

| Step                       | API call                                                               | What changes in `participants`                                                                                                                                                                                                            |
| -------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Join with code and name | `POST /api/sessions/join`                                              | New row: `display_name`, `identity_reference`, `admission_state = PENDING`, `connection_state = DISCONNECTED`, `requested_at`. Nothing is saved when the code is wrong or expired, the class is ended or full, or the student is blocked. |
| 2a. Admitted               | Automatic in an `AUTO` class, or teacher `APPROVE` in a `MANUAL` class | `admission_state = ADMITTED`, `admitted_at`                                                                                                                                                                                               |
| 2b. Rejected               | Teacher `REJECT`                                                       | `admission_state = REJECTED`, `rejected_at`                                                                                                                                                                                               |
| 3. Check own status        | `GET /api/sessions/:id/admission`                                      | Nothing                                                                                                                                                                                                                                   |
| 4. Get a session           | `POST /api/sessions/:id/participant-session`                           | Nothing. The token lives only in the cookie.                                                                                                                                                                                              |
| 5. Start watching          | `POST /api/sessions/:id/stream/connect`                                | `connection_state = CONNECTED`, `last_seen_at`                                                                                                                                                                                            |
| 6. Stop watching           | `POST /api/sessions/:id/stream/disconnect`                             | `connection_state = DISCONNECTED`, `last_seen_at`                                                                                                                                                                                         |

Code: [pending-request.service.ts](../../apps/api/src/modules/admission/pending-request.service.ts), [seat-allocation.service.ts](../../apps/api/src/modules/admission/seat-allocation.service.ts), [admission-approval.service.ts](../../apps/api/src/modules/admission/admission-approval.service.ts), [student-stream.service.ts](../../apps/api/src/modules/broadcast/student-stream.service.ts).

### When the same browser joins again

The browser sends its `student_pending` cookie, so the server finds the same row instead of adding a new one (T13.49):

- **Still waiting:** keeps waiting under the new name. `requested_at` stays the first request time.
- **Admitted:** nothing changes.
- **Rejected or removed:** goes back to `PENDING` under the new name and waits for the teacher again. `rejected_at` or `removed_at` stays on the row.
- **Blocked:** refused with `BLOCKED`.

**If an admitted student loses the connection:** the browser repeats step 4 with the same cookie and gets a new session for the same row, without the join code. The seat, `requested_at` and attendance record do not change. Once the class is ending or has ended, step 4 answers `CLASS_ENDED` (T20.04).

**If the first response is lost:** the server saved the join, but the browser never got the response or the cookie, so its retry has no cookie. The browser makes a `requestKey` (a UUID) before its first submit and sends the same one on every retry. With no cookie, the server derives the credential from that key, so the retry finds the same row and gets the same cookie: the teacher sees the student once, and in an `AUTO` class they use one seat. The key itself is never stored. A retry without a key or a cookie cannot be told apart from a new student.

A browser that has lost the cookie later (cleared data, private window, another device) gets a new row and counts as a new student.

## The `participants` row

| Column                     | Value                                                                                                                              | Set by                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `id`                       | UUID                                                                                                                               | Join                             |
| `classroom_session_id`     | The class the code belongs to                                                                                                      | Join                             |
| `display_name`             | The name the student typed, 2–200 characters after trimming                                                                        | Join, and again on a repeat join |
| `identity_reference`       | HMAC-SHA256 of the class id, keyed by the browser secret. Different in each class, so one browser cannot be linked across classes. | Join                             |
| `admission_state`          | `PENDING`, `ADMITTED` or `REJECTED`                                                                                                | Join, admit, reject              |
| `connection_state`         | `DISCONNECTED` or `CONNECTED`                                                                                                      | Join, stream connect/disconnect  |
| `requested_at`             | First join time                                                                                                                    | Join                             |
| `admitted_at`              | Admission time                                                                                                                     | Admit                            |
| `rejected_at`              | Rejection time                                                                                                                     | Reject                           |
| `last_seen_at`             | Last stream connect or disconnect                                                                                                  | Stream connect/disconnect        |
| `removed_at`, `blocked_at` | Never set: no API removes or blocks a student yet                                                                                  | —                                |

## What is not recorded

- **Who the student really is:** no student ID, email, account, device or IP address. Only the name they typed.
- **Join history:** `admission_requests` exists (CR-02) but nothing writes to it. A repeat join overwrites the name, so earlier names and attempts are lost.
- **Connection history:** `participant_sessions` exists (CR-02) but nothing writes to it. Only the last connect or disconnect time is kept.
- **Audit:** no `audit_events` for joining, admitting or rejecting a student. Audit is written only for the teacher's broadcast and media-closing operations.
- **Remove and block:** the teacher can only approve or reject. The columns and states exist, but no endpoint sets them.
- **Attendance of guests not on the roster:** only a guest matched to an expected student gets an attendance record. See [Attendance](../architecture/05-api-design.md#attendance-t1625t1629).

## What this lets us answer after a class

| Question                                        | Answer from the data                                          |
| ----------------------------------------------- | ------------------------------------------------------------- |
| Who asked to join?                              | Yes, by the name they typed                                   |
| Who was admitted or rejected, and when?         | Yes                                                           |
| When was each student last connected?           | Yes, the last time only                                       |
| Is "Dara" really the student Dara?              | No                                                            |
| How many times did a student connect or rejoin? | No                                                            |
| Who admitted or rejected each student?          | No (no audit; `admission_requests.decided_by` is not written) |
| Did a student attend the whole class?           | No                                                            |

## Open decisions that affect this

- **D03 — student identity and block duration:** how strong student identity is, whether a name or ID is used, and how long a block lasts. A block today reaches only a browser that kept its cookie.
- **D01 — role catalog:** whether a Student (`STU`) role exists. The seed creates only `SYS`, `TCH` and `NET`; students are guests.
- **MVP-D02 — students are temporary guests; display name required:** applied in the prototype, needs teacher approval. Making the name optional (anonymous joining, as in Slido) would need this changed first.
- **D02 — admission timeout:** waiting requests never expire yet.
- **D13 — logging and retention:** how long participant rows are kept and when they are anonymised.
- **CR-02:** whether `admission_requests` and `participant_sessions` stay and start being written, which would give join and connection history.
- **Wording conflict:** [roles and permissions](../requirements/roles-and-permissions.md) says "no automatic admission" for requesting admission, but MVP-D03 and the code admit students straight away in an `AUTO` class.
