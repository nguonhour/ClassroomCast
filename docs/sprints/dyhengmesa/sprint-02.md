# Sprint 02 — Dyhengmesa

Policy service, media integration and Scrum facilitation

**Planned window** · 14–25 December 2026  
**Team goal** · Integrate attendance, participant controls, verified restrictions and restoration.  
**Assignments** · 35 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-02)

## Current position

Scheduled for a later sprint. Confirm carry-over and dependencies at planning.

## Participant management

Prerequisite from the roadmap — Admission and media grants.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.06 | Revoke viewing grants | Withdraw the removed or blocked participant’s permission to watch the broadcast. | M / Must | Planned | — |
| T16.07 | Terminate participant media | Disconnect the affected participant’s active media session so an open stream also ends. | M / Must | Planned | — |
| T16.08 | Verify termination | Check the media server or viewer to confirm that the participant actually lost the stream. | M / Must | Planned | — |

## Broadcast controls

Prerequisite from the roadmap — Basic broadcast verified.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.39 | Implement pause | Pause delivery of the teacher’s shared media while keeping the classroom session open. | M / Must | Planned | — |
| T16.40 | Implement resume | Allow an authorized teacher to continue a paused broadcast and verify delivery resumes. | M / Must | Planned | — |
| T16.41 | Implement confirmed stop | Stop the broadcast and report completion after checking the media server’s state. | M / Must | Planned | — |
| T16.42 | Implement microphone capture | Request microphone access and add the selected audio track to the teacher’s broadcast. | M / Must | Planned | — |
| T16.43 | Implement supported system audio | Include shared system audio when the browser and selected capture source support it. | M / Must | Planned | — |
| T16.52 | Emit broadcast events | Notify viewers and teacher controls when the broadcast changes state. | M / Must | Planned | — |
| T16.54 | Test audio and control failure paths | Try denied microphone access, unsupported audio and failed controls; check that the UI accurately reports each result. | M / Must | Planned | — |

## Restriction profiles

Prerequisite from the roadmap — Policy authority confirmed.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T16.57 | Implement create profile API | Let an authorized user save a named profile containing the selected restriction rules. | S / Must | Planned | — |
| T16.58 | Implement list API | Return the restriction profiles the current user is allowed to see. | M / Must | Planned | — |
| T16.59 | Implement edit API | Save permitted changes to a profile while preserving the version information required for active use. | M / Must | Planned | — |
| T16.60 | Implement archive API | Retire a profile from future selection while preserving its historical references. | M / Must | Planned | — |
| T16.61 | Validate domains | Reject malformed domain entries and tell the editor which value needs correction. | M / Must | Planned | — |
| T16.62 | Validate rule conflicts | Detect contradictory block and exception rules and apply the agreed conflict rules before saving. | M / Must | Planned | — |
| T16.64 | Protect local paths | Prevent a profile from disrupting local joining, classroom controls or media endpoints. | M / Must | Planned | — |
| T16.71 | Test invalid and conflicting rules | Try malformed domains and conflicting rules and confirm the result matches the validation policy. | M / Must | Planned | — |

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

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
