---
name: classroomcast-ux-ui
description: Use when designing, building, writing copy for, or reviewing any ClassroomCast UX/UI — MVP app screens (teacher, student, admin) or the landing page.
---

# ClassroomCast UX/UI

ClassroomCast is a local-network classroom tool. A teacher shares screen and sound with 50–150 student browsers, admits who joins, and applies website restrictions that are verified and then restored after class. It works without internet.

This skill covers UX/UI only: screens, flows on screen, copy, status labels, visual style and accessibility. The rules below are complete on their own. The reference files sit next to this file, in `references/`.

## 1. Sources of truth

Read the matching reference file before you design or review a screen. If it disagrees with this file, the reference wins: say so, so this file can be fixed.

| What                       | File (relative to this skill)                                                                          | Use it for                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| V1.0 prototype (48 boards) | `references/v1-prototype/` — start at `Main.dc.html`; UI01–UI36 map in §1b                             | The answer to "what should this screen look like and say": layout, copy, states. |
| MVP prototype (25 screens) | `references/mvp-prototype/` — file names in §1a                                                        | The earlier MVP version, kept for history. V1.0 wins where they differ.          |
| Design tokens              | `references/tokens.json`                                                                               | Exact colours, type scale, spacing, radius, sizes, each with its intended use.   |
| Landing page               | `references/landing/Landing.dc.html`                                                                   | The only place the landing look is used.                                         |
| Workflows F01–F18          | `docs/architecture/02-system-workflows.md` (repo root)                                                 | Every action's normal path and failure path.                                     |
| Data model v0.2            | `docs/database/detailed-database-design.md` (repo root)                                                 | Which data and states exist (§7).                                                |
| Business rules             | `docs/requirements/business-rules.md` (repo root)                                                      | BR05, BR06, BR09, BR11, BR12 and BR14 shape the UI.                              |

How to read the `.dc.html` files:

- Each file is one screen. The visible markup is inside `<x-dc>`, and the screen's states and sample data are in the `class Component` script at the bottom.
- `{{name}}` holes and `<sc-if>` / `<sc-for>` blocks show where content changes with state.
- To see a screen, open it in a browser. `support.js` is a small preview runtime, and the fonts load from Google Fonts, so you need internet for this preview only.
- Online versions (sign-in needed):
  - V1.0 prototype: https://claude.ai/artifact/BpCm4P45ejr1fAV2tVet58
  - MVP prototype: https://claude.ai/artifact/Bcp69MqH8oYR9KG8zMwFPz
  - Landing page: https://claude.ai/artifact/JX1Z78gbSGrZXcUQM1vTSR
  - Workflows board: https://claude.ai/artifact/UXNc3CdMt1eQUC6UMRfc5Z

### 1a. Screen files

| Code | File               | Code | File               | Code | File                 |
| ---- | ------------------ | ---- | ------------------ | ---- | -------------------- |
| T1   | `TeacherSignIn`    | S1   | `StudentJoin`      | A1   | `AdminProfiles`      |
| T2   | `TeacherHome`      | S2   | `StudentWaiting`   | A2   | `AdminProfileEditor` |
| T3   | `TeacherCreate`    | S3   | `StudentViewer`    | A3   | `AdminEnforcement`   |
| T4   | `TeacherReady`     | S4   | `StudentEnded`     | A4   | `AdminUsers`         |
| T5   | `TeacherLive`      | S5   | `StudentMaterials` | A5   | `AdminApply`         |
| T6   | `TeacherEnded`     | S6   | `StudentMobile`    | A6   | `AdminSchedules`     |
| T7   | `TeacherProjector` |      |                    | A7   | `AdminHealth`        |
| T8   | `TeacherMaterials` |      |                    | A8   | `AdminAudit`         |
| T9   | `TeacherHistory`   |      |                    | A9   | `AdminSetup`         |

Every file ends in `.dc.html`.

Screen codes (files in §1a):

- T1–T9 teacher: sign in, my classes, create, join info + start, live class, ended, projector, materials, history.
- S1–S6 student: join, waiting, viewer, ended + messages, materials + raise hand, phone join.
- A1–A9 admin: profiles, edit profile, enforcement, users & roles, apply wizard, schedules, health, audit log, setup checks.

Open decisions (D02, D03, D04, D05, D08, D11, D13, D15, D16, D18, Finding 6) are not settled. Design the default the prototype shows and flag the decision by its ID. Don't decide it yourself.

### 1b. V1.0 screen files (UI01–UI36)

| ID | File | ID | File | ID | File |
| --- | --- | --- | --- | --- | --- |
| UI01 | `GuestLanding` | UI12 | `StudentJoin` | UI24 | `AdminUsers` |
| UI02 | `TeacherSignIn` | UI12m | `StudentMobile` | UI25 | `StaffCreate` |
| UI02b | `PortalSelect` | UI13 (+UI32–34) | `StudentViewer` | UI26/27 | `StaffEdit` |
| UI03 | `TeacherHome` | UI14 | `TeacherEnded` | UI28 | `AppSettings` |
| UI04 | `TeacherCreate` | UI15 | `SysHome` | UI29 | `AdminAudit` |
| UI05 | `TeacherReady` | UI16 | `AdminEnforcement` | UI30 | `AdminSetup` |
| UI05b | `TeacherProjector` | UI16b | `AdminApply` | UI31 | `StudentWaiting` |
| UI06 | `TeacherLive` | UI17 | `AdminHealth` | UI35/36 | `StudentEnded` |
| UI07 | `ScreenShare` | UI18 | `TeacherHistory` | | |
| UI08 | `ParticipantManage` | UI19 | `ClassDetails` | | |
| UI09 | `AttendanceDash` | UI20 | `RosterEditor` | | |
| UI10 | `TeacherRestrictions` | UI21 | `RosterImport` | | |
| UI11 | `AdminProfiles`, `AdminProfileEditor` | UI22 | `AttendanceCorrect` | | |
| | | UI23 | `AttendanceReport` | | |

Responsive previews: `TeacherHome-Laptop`, `TeacherHome-Tablet`, `AdminUsers-Tablet`, `StudentWaiting-Phone`, `StudentViewer-Phone`, `StudentViewer-Landscape`, `TeacherProjector-1080`.
V1.0 rules on screen: SYS and NET are separate portals; students are guests with a required display name; attendance time is the first valid join request and exactly 15:00 is Present; a failed restriction check stops the class start (override only with permission, a reason and a lasting warning). Attendance and roster screens are marked "Needs schema change · CR-01".

## 2. How to do a UX/UI task

1. **Pick the surface.** Is it the app (MVP look, §5) or the landing page (§6)? Never mix the two.
2. **Find the matching prototype screen and flow** (screen code, F-number). Reuse its layout, words and states before inventing anything.
3. **List every state before you draw:** empty, loading, success, every failure path in the flow, and the in-between states (applying, restoring, reconnecting). A screen isn't done until each one is designed.
4. **Write the copy** with §3, and the status labels with §4.
5. **Apply the tokens and components** from §5 or §6.
6. **Check the data** (§7): show only what the model stores, and flag gaps.
7. **Run the review checklist** (§9) and report anything that doesn't pass.

## 3. Copy

**Language:** English only for now; Khmer comes later. Keep every string in a translation file keyed by ID (`liveClass.endDialog.title`). Leave room for labels about 40% longer, and never put text in images.

**Voice:** like a helpful colleague in the room. Short sentences, "you", present tense.

- Sentence case everywhere ("End class", not "End Class"). The only uppercase is small eyebrow labels, done with CSS.
- **Every message says what happened, then what to do next.**
  - "Code not found. Check the code on the board and try again."
  - "Your teacher hasn’t started the class yet. This page updates by itself."
  - "Class is full · 45/45. Ask your teacher — they can add seats or let someone out."
- **Name the consequence before a risky action:** "Everyone loses access and sharing stops. Lab 3’s network rules go back to normal."
- Buttons start with a verb: Share screen, Admit, Reject, Remove, End class, Retry restore. Never "OK" or "Submit".
- A destructive dialog's title is a question ("End this class?"). Its buttons say exactly what happens ("Keep class open" / "End class").
- **Never claim success that hasn’t been checked.** "Restrictions verified" only after read-back and the test device both pass.

**Words** — teacher and student screens never show technical or database terms:

| Say                         | Not                                     |
| --------------------------- | --------------------------------------- |
| class                       | session                                 |
| share, sharing, live        | publish, publication, broadcast, SFU    |
| waiting, waiting room       | pending, admission                      |
| in class                    | admitted participant                    |
| restrictions, network rules | policy, lease, profile version, adapter |
| restore, restored           | rollback, release                       |
| verified, checked           | read-back, observed, idempotency        |
| join code                   | hash, token                             |

Admin screens may name technology where it helps (VLAN, DNS, network filter) and show a short reference IT can quote (`OP-2291`). Never show table names, field names or raw IDs.

**Formats:**

- times 24-hour `08:02`, with seconds only in the audit log
- dates `30 Nov 2026`
- counts with the limit: "38 of 45", "45/45"
- codes, URLs and hostnames in mono: `K7Q-42M`, `cast.lab3.local/join`
- Never invent numbers or claims. Capacity is "planned for 50–150" until tests prove it.

## 4. Status labels

Each state in the data model has one label and one tone. Use these exact words.

| Area    | State                                                                                 | Label                                                                                                                              | Tone                                                      |
| ------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Class   | Created / Open / Ending / Ended                                                       | Created — not started / Class open / Ending… / Class ended                                                                         | neutral / success / info / neutral                        |
| Class   | Ending + media closure unresolved                                                     | Class ending — cleanup unresolved                                                                                                  | danger                                                    |
| Sharing | Not publishing / Publishing / Broadcasting / Paused / Stopping / Stopped / Unresolved | Not sharing / Starting… / Live / Paused / Stopping… / Stopped / Sharing problem                                                    | neutral / info / live / warning / info / neutral / danger |
| Student | Pending / Admitted / Rejected / Removed / Blocked                                     | Waiting / In class / Rejected / Removed / Blocked                                                                                  | warning / success / neutral / danger / danger             |
| Student | Admitted + Disconnected                                                               | Reconnecting…                                                                                                                      | warning (still in class)                                  |
| Network | No active lease                                                                       | No restrictions                                                                                                                    | neutral                                                   |
| Network | Applying / Verified / Degraded / Restoring / Restored / Unresolved                    | Applying restrictions… / Restrictions verified / Check failed / Restoring… / Restored · verified / Restore failed (keeps retrying) | info / success / warning / info / success / danger        |

Rules the UI must show:

- **Class, sharing and network results are separate.** Pausing or stopping sharing never ends the class or removes students (BR05).
- **A dropped connection is not removal.** "Reconnecting…" comes from the connection state, and the student stays in class.
- **Ending a class (BR11):** check media closure first. Show "Class ended" plus the network result (restored, not needed, or restore failed) as two separate results. Never label an unknown restore as "not needed".
- **Unresolved stays visible** until someone resolves it (BR12). Retry is safe and never applies twice (BR06): say so next to Retry buttons.
- Every status chip has a text label. Colour is never the only signal.

## 5. App look (MVP) — every teacher, student and admin screen

**Colours**

| Token                                | Hex                         | Use                                                            |
| ------------------------------------ | --------------------------- | -------------------------------------------------------------- |
| paper                                | #F7F3EA                     | page background                                                |
| surface                              | #FFFFFF                     | cards, sidebar, dialogs, inputs                                |
| sand                                 | #EFE8DA                     | quiet fills, neutral chips, tips                               |
| line                                 | #E2D9C6                     | 1px borders                                                    |
| ink / ink-2 / ink-3                  | #1B1F33 / #4A4F66 / #5E6275 | text: main / secondary / hints (ink-3 is the lightest allowed) |
| indigo / indigo-strong / indigo-soft | #1F2A5C / #151D45 / #E3E6F4 | brand, primary buttons, links, active nav                      |
| saffron / saffron-strong             | #E89B2D / #D4861A           | **one hero button per screen** (the next step), with ink text  |
| clay                                 | #B5523B                     | silk band only — never text or status                          |
| success + soft                       | #1C7A45 / #DCF1E3           | verified, in class, healthy, restored                          |
| warning + soft                       | #8A5200 / #FBEACC           | waiting, degraded, reconnecting                                |
| danger + soft                        | #B42318 / #FBE0DC           | failed, unresolved, removed, destructive actions               |
| info + soft                          | #1D5FA8 / #E1ECF8           | applying, in progress (blue since V1.0; was teal)              |
| live                                 | #D92D3A                     | the Live chip only, with white text                            |
| stage / stage-ink                    | #0D1117 / #C9D1D9           | the area that holds the shared screen                          |

**Type:**

- Kantumruy Pro for all UI. It covers Khmer, so keep it.
- JetBrains Mono for codes, URLs, hostnames and times.
- Scale: page title 26/34 bold · dialog title 24/32 bold · section 17/24 semibold · body 15 or 14 · small 13 · caption 12 · eyebrow 12 semibold uppercase · join code 72 mono.
- Fonts are self-hosted, because the app works offline: never load from Google Fonts or a CDN.

**Spacing:** 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40.
**Radius:** 6 tags · 8 controls · 12 cards · 14 dialogs and stage · pill for chips.
**Elevation:** cards use a 1px border, never a shadow. Only dialogs get a shadow, over a 60% ink scrim.

**Signature:** the silk band, a 6px repeating diagonal of saffron, indigo and clay across the top of every screen. It's decorative (aria-hidden). Leave it off the student viewer.

**Layout:**

- Teacher and admin screens: 248px sidebar plus a fluid main area with 40px side padding.
- Student screens: top bar plus a centred card, max 460–500px.
- At 390px wide the sidebar stacks, toolbars wrap, and tables scroll inside their card.

**Components:**

- Button: hero, primary, secondary, danger, danger solid, ghost. 44px tall, or 36px only in dense lists.
- Status chip: 7 tones.
- Nav item, with active and badge states.
- Card: default, quiet, alert.
- Field: text, code input or select, with hint and error.
- Silk band.

**Icons:** Lucide-style line icons, 2px stroke, `currentColor`. 18px in nav and buttons, 20–22px in cards, 36–40px in empty states. No emoji, no filled icon sets.

**Motion:** only status changes and the live dot. Calm screens: the lesson on the stage is the brightest thing.

## 6. Landing page look — the explainer page only

- **Page:** #F4EFE4, with a faint isometric grid made of two `repeating-linear-gradient`s at 30° and 150°, ink at 5%, 26px step.
- **Cards:** #FBF8F1, 1px #DDD3BF border, radius 16.
- **Pressable pieces:** 2px ink outline with a hard `0 3px 0 #1B1F33` shadow, 6px on hero cards. They press down on click.
- **Pastel tags with ink text:** saffron #FBE6BF · sage #DCEBD3 · lavender #E5E2F6 · clay #F6DCD2 (danger text #8E3B26) · indigo #E3E6F4.
- **Buttons:** primary #F6D7A1, go #DCEBD3.
- **Highlighter:** one key phrase per heading gets `linear-gradient(transparent 55%, #F6D7A1 55%)`.
- **Type:** JetBrains Mono 800 for headings, buttons, tags and eyebrows. Kantumruy Pro for paragraphs.
- **Isometric scenes** (30°, 2px ink stroke):
  - teacher = indigo block
  - network filter = saffron gate, clay when there's a problem
  - students = pawns: sage in class, lavender waiting, saffron reconnecting
  - video = saffron dots moving teacher → students
  - blocked site = clay dot stopped at the gate
- **Motion:** 1.5–2.5 s loops. Hidden under `prefers-reduced-motion`.
- **Sections:** hero · three jobs · how a class runs (6 steps, with "Show failure") · network rules · students · when things go wrong · roles · call to action. Max width 1240px. The main CTA is "Open the MVP prototype".

## 7. Fit with the data model (v0.2)

The model stores: User, ClassroomSession (class state, sharing state, media closure), Participant (admission and connection state, last seen), PolicyProfile (name), PolicyVersion (version number), EnforcementScope, PolicyLease (lease state, expiry), PolicyOperation (result, retries, verified at) and AuditEvent.

**Known gaps** — the V1.0 prototype shows these, but the model has no field yet. They are collected in change request CR-01 (`docs/database/cr-01-roster-and-attendance.md`). Keep them in designs, label roster and attendance screens "Needs schema change · CR-01", and don't add new gaps:

- class title, description, seat count and kit (no `ClassroomSession.title`, `capacity` or scope link)
- expected roster and attendance records (excluded by D25), including corrections and finalisation
- the per-teacher permission to start a class without restrictions after a failed check (MVP-D08)
- approval of a profile version per kit
- materials, schedules and raise hand (Future Version only)

Already in the model since v0.2: staff full name (`User.fullName`), kit name (`EnforcementScope.name`), guest display name and first request time (`Participant.displayName`, `Participant.requestedAt`).

**Never design** chat, recording, monitoring of student screens, or anything showing browsing history.

## 8. Accessibility (must pass)

- Text contrast is at least 4.5:1, including small grey labels.
- Touch targets are 44px.
- Use real buttons, links, inputs and labels.
- Icon-only buttons get an `aria-label`.
- Dialogs: `role="dialog"`, `aria-modal`, a labelled title, a focus trap, and focus returns to the trigger on close.
- Status changes (admitted, sharing started, restore result) are announced in a polite live region.
- A visible 3px saffron focus ring on every interactive element.
- Colours that must be told apart also differ in lightness.
- Respect reduced motion.

## 9. Review checklist

Report each item that fails, with the screen code and a one-line fix.

- [ ] Right look for the surface (§5 app or §6 landing). Nothing mixed.
- [ ] Matches its prototype screen and flow, including every failure state.
- [ ] Copy follows §3: sentence case, what happened plus what next, verb buttons, no technical words on teacher and student screens.
- [ ] Status labels and tones match §4. Class, sharing and network results are shown separately.
- [ ] Only the tokens in §5/§6. One saffron hero button per screen at most.
- [ ] Shows only data the model has. Gaps are flagged.
- [ ] Works at 390px wide.
- [ ] Accessibility (§8) passes.
- [ ] No emoji, no lorem ipsum, no invented numbers.
