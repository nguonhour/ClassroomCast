# Sprint 02 — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 35 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

- **Participant media revocation (`T16.06–T16.08`):** Merged into `develop` via [PR #54](https://github.com/nguonhour/ClassroomCast/pull/54) (`ba0eea3`) and verified locally.
- **Broadcast controls & audio (`T16.39–T16.43`, `T16.52`, `T16.54`):** Implemented and tested locally on `feat/broadcast-controls-audio` (`6141d9e`).
- **Restriction profile APIs & validation (`T16.57–T16.62`, `T16.64`, `T16.71`):** Implemented and tested locally on `feat/restriction-profile-apis` (unit tests, PostgreSQL E2E `restriction-profiles.e2e-spec.ts`, and Postman). Open decisions marked `TODO(D07)`, `TODO(D15)`, and `TODO(D27)`.
- **Next up:** Policy apply and restore (`T16.74–T16.91`).

## Participant management

Prerequisite from the roadmap — Admission and media grants.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.06 | Revoke viewing grants | Withdraw the removed or blocked participant’s permission to watch the broadcast. | M / Must | Tested locally | [PR #54](https://github.com/nguonhour/ClassroomCast/pull/54) (`ba0eea3`), merged into `develop`; unit + Postman verified |
| T16.07 | Terminate participant media | Disconnect the affected participant’s active media session so an open stream also ends. | M / Must | Tested locally | [PR #54](https://github.com/nguonhour/ClassroomCast/pull/54) (`ba0eea3`), merged into `develop`; unit + LiveKit verified |
| T16.08 | Verify termination | Check the media server or viewer to confirm that the participant actually lost the stream. | M / Must | Tested locally | [PR #54](https://github.com/nguonhour/ClassroomCast/pull/54) (`ba0eea3`), merged into `develop`; unit + LiveKit verified |

## Broadcast controls

Prerequisite from the roadmap — Basic broadcast verified.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.39 | Implement pause | Pause delivery of the teacher’s shared media while keeping the classroom session open. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); unit + Postman verified |
| T16.40 | Implement resume | Allow an authorized teacher to continue a paused broadcast and verify delivery resumes. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); unit + Postman verified |
| T16.41 | Implement confirmed stop | Stop the broadcast and report completion after checking the media server’s state. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); unit + Postman verified |
| T16.42 | Implement microphone capture | Request microphone access and add the selected audio track to the teacher’s broadcast. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); web Vitest verified |
| T16.43 | Implement supported system audio | Include shared system audio when the browser and selected capture source support it. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); web Vitest verified |
| T16.52 | Emit broadcast events | Notify viewers and teacher controls when the broadcast changes state. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); API + web unit verified |
| T16.54 | Test audio and control failure paths | Try denied microphone access, unsupported audio and failed controls; check that the UI accurately reports each result. | M / Must | Tested locally | `feat/broadcast-controls-audio` (`6141d9e`); API + web unit verified |

## Restriction profiles

Prerequisite from the roadmap — Policy authority confirmed.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.57 | Implement create profile API | Let an authorized user save a named profile containing the selected restriction rules. | S / Must | Tested locally | `feat/restriction-profile-apis`; unit, `restriction-profiles.e2e-spec.ts` & Postman verified |
| T16.58 | Implement list API | Return the restriction profiles the current user is allowed to see. | M / Must | Tested locally | `feat/restriction-profile-apis`; unit, `restriction-profiles.e2e-spec.ts` & Postman verified |
| T16.59 | Implement edit API | Save permitted changes to a profile while preserving the version information required for active use. | M / Must | Tested locally | `feat/restriction-profile-apis`; unit, `restriction-profiles.e2e-spec.ts` & Postman verified |
| T16.60 | Implement archive API | Retire a profile from future selection while preserving its historical references. | M / Must | Tested locally | `feat/restriction-profile-apis`; unit, `restriction-profiles.e2e-spec.ts` & Postman verified |
| T16.61 | Validate domains | Reject malformed domain entries and tell the editor which value needs correction. | M / Must | Tested locally | `feat/restriction-profile-apis`; `policy-rule-validator.spec.ts`, E2E & Postman verified |
| T16.62 | Validate rule conflicts | Detect contradictory block and exception rules and apply the agreed conflict rules before saving. | M / Must | Tested locally | `feat/restriction-profile-apis`; `policy-rule-validator.spec.ts`, E2E & Postman verified |
| T16.64 | Protect local paths | Prevent a profile from disrupting local joining, classroom controls or media endpoints. | M / Must | Tested locally | `feat/restriction-profile-apis`; `policy-rule-validator.spec.ts`, E2E & Postman verified |
| T16.71 | Test invalid and conflicting rules | Try malformed domains and conflicting rules and confirm the result matches the validation policy. | M / Must | Tested locally | `feat/restriction-profile-apis`; 29 API unit suites + 3 PostgreSQL E2E suites passed |

## Policy apply and restore

Prerequisite from the roadmap — Profiles; isolated DNS spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.74 | Implement AdGuard adapter | Translate the backend’s policy requests into calls to the local AdGuard Home service. | M / Must | Planned | — |
| T16.75 | Implement enforcement health check | Check whether the DNS enforcement service is reachable and able to respond. | M / Must | Planned | — |
| T16.78 | Read baseline configuration | Read the network’s current DNS settings before applying any classroom restriction. | M / Must | Planned | — |
| T16.80 | Apply policy | Send the selected classroom restrictions to the authorized network’s filtering service. | M / Must | Planned | — |
| T16.81 | Read back configuration | Read the running filter configuration back and compare it with the requested settings. | M / Must | Planned | — |
| T16.83 | Verify blocked domain | From the affected client, confirm the chosen restricted test domain is blocked. | M / Must | Planned | — |
| T16.84 | Verify allowed exception | From the same client, confirm an approved exception remains reachable. | M / Must | Planned | — |
| T16.86 | Implement operation status API | Return a policy operation’s current stage, outcome and any checks still awaiting verification. | M / Must | Planned | — |
| T16.88 | Restore owned changes | Undo the classroom’s recorded changes while preserving unrelated network settings. | M / Must | Planned | — |
| T16.89 | Verify restoration | Check the restored configuration and client behavior before marking restoration successful. | M / Must | Planned | — |
| T16.90 | Reconcile failed apply | After a failed apply, compare actual settings with the saved snapshots and record or repair partial changes. | M / Must | Planned | — |
| T16.91 | Reconcile failed restore | After a failed restore, determine which owned changes remain and recover them safely. | M / Must | Planned | — |

## Integration tests

Prerequisite from the roadmap — Each feature ready before its tests.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T17.03 | Test media revocation | Withdraw a viewing grant and verify that access ends for a guest who was already watching. | M / Must | Planned | — |
| T17.04 | Test pause and resume | Pause and resume a real stream and compare teacher controls with what the guest receives. | M / Must | Planned | — |
| T17.05 | Test profile validation | Submit valid and invalid restriction profiles and verify the server and editor agree on the outcome. | M / Must | Planned | — |
| T17.06 | Test policy apply and restore | On the authorized test network, verify blocked and allowed domains before application, during enforcement and after restoration. | M / Must | Planned | — |

## Midterm demo

Prerequisite from the roadmap — Integrated core features.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T18.04 | Prepare policy demo | Demonstrate an authorized restriction, a working exception and verified restoration on the test network. | S / Must | Planned | — |

## Review and carry-over

- **Pending decisions noted in code:** `TODO(D07)` (JSONB policy rule contract and parent-block/child-exception precedence), `TODO(D15)` (exact `SYS` vs `NET` scope-approval boundary for `T16.63`), and `TODO(D27)` (candidate audit action names for profile CRUD).
- **Awaiting review/acceptance:** `T16.06–T16.08` (merged in PR #54), `T16.39–T16.43`, `T16.52`, `T16.54` (`feat/broadcast-controls-audio`), and `T16.57–T16.62`, `T16.64`, `T16.71` (`feat/restriction-profile-apis`).
- **Next action:** Proceed to policy apply and restore (`T16.74–T16.91`).

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
