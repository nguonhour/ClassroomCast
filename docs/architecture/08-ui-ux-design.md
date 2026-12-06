# UI and UX design

**Version:** 0.1 · **Prepared:** 9 November 2026 · **Status:** Proposed review draft; no teacher approval or product test execution claimed.

## 1. Screen inventory proposal

| Role / screen | Primary actions | Required visible states | Flows |
|---|---|---|---|
| Teacher class page | Create/start/end; show URL/code/QR; select assigned profile | Created/open/ending/ended, actual restriction status | F04/F01/F13 |
| Teacher broadcast panel | Capture, supported audio/quality, pause/resume/stop | Requested versus confirmed publishing state, capture limitation | F06/F07 |
| Teacher roster | Approve/reject/remove/block | Pending/admitted/blocked/removed, connection and unresolved cleanup | F05/F08 |
| Student join | Network instructions, code, optional agreed ID | Invalid/full/pending/rejected/closed | F05 |
| Student viewer | Playback, volume, fullscreen | Admitted waiting, viewing, media unavailable, revoked/ended | F06/F07/F12 |
| Scoped policy dashboard | Profiles, approved scope, apply/restore | Saved/applying/verified/degraded/restoration unresolved; scope/time | F09/F10/F14 |
| Authorized diagnostics | Component health and recovery evidence | Component fault, action pending, verified or unresolved result | F15 |
| SYS administration | Accounts/roles/settings within agreed scope | Permission denied, validated changes, audit outcome | D01/D14 proposals |

## 2. Interaction rules

Starting class and starting screen capture are distinct. Stop sharing must not look like End class. A saved profile must not display a verified badge. Provide actionable error text without exposing credentials or another class's data. Teacher approval is not the same as media becoming available. Show pending restoration after verified class closure.

## 3. Accessibility and review

Use readable labels, keyboard-operable controls and text/icons alongside color. The board's MoSCoW palette denotes priority only; operational success/failure needs a separate labeled legend. Accessibility specifics and supported browser/layout matrix require usability review rather than an unsupported conformance claim.

## 4. Prototype evaluation

Give pilot teacher tasks: create class, share joining information, start screen/audio, admit/remove student, stop sharing, end class and interpret restoration failure. Students join, adjust playback, recover connection and recognize denied access. Record completion, assistance, error interpretation and improvement; do not invent trial results.

## 5. V1.0 prototype (6 December 2026)

**Status:** Prototype only. Not tested with teachers or students, and not implemented. Online version: https://claude.ai/artifact/BpCm4P45ejr1fAV2tVet58. Copy in the repo: `.agents/skills/classroomcast-ux-ui/references/v1-prototype/` (start at `Main.dc.html`).

The V1.0 prototype expands the screen inventory in §1 into UI01–UI36, in four portals:

| Portal | Screens |
|---|---|
| Teacher | UI02 staff login, UI02b portal choice, UI03 dashboard, UI04 create class, UI05 joining info + start, UI05b projector, UI06 live class, UI07 screen-share setup, UI08 participants, UI09 attendance, UI10 website restrictions, UI14 end class + closure, UI18 history, UI19 class details, UI20 roster, UI21 CSV import, UI22 attendance correction, UI23 attendance report |
| Guest (no account) | UI01 local landing, UI12/UI12m join, UI31 waiting, UI13 viewer with UI32–34 states, UI35/36 denied, removed, ended |
| System administrator (SYS) | UI15 dashboard, UI24 staff list, UI25 create, UI26/27 edit and roles, UI28 settings, UI29 audit log, UI11 restriction profiles |
| Network administrator (NET) | UI16 network dashboard, UI16b apply and verify, UI17 diagnostics and recovery, UI30 network scopes and readiness |

It follows the UI brief decisions MVP-D01–D09 (see the [decision log](../project-management/decision-log.md#4-v10-ui-brief-decisions-mvp-d01d09)): portable kits only; guests with a required display name; automatic or teacher-approved admission; one active class per kit; the class start stops if restrictions can't be verified, and an override needs permission, a reason and a lasting warning. Class, sharing, network and attendance results are always shown separately. Capacity is shown as "not tested".

Roster and attendance (UI09, UI20–UI23) need schema change request [CR-01](../database/cr-01-roster-and-attendance.md) and are labelled "Needs schema change · CR-01" on screen.

Materials, raise hand, schedules and import/export are kept only as "Future Version — Not in MVP".
