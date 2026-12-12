# Sprint 01 — Sengkea

Teacher and administrator interface and UX

**Planned window** · 30 November–11 December 2026  
**Team goal** · Demonstrate staff login, guest admission, basic broadcast and safe classroom closure.  
**Assignments** · 31 individual and 4 shared. [Shared checklist](../README.md#shared-sprint-01)

## Current position

Sprint 1 interface implementation awaits member evidence. Start with the staff login screen (T12.20) and connect it to the login API (T12.22).

## Staff interface

Prerequisite from the roadmap — Auth contract; API integration after auth API.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T12.20 | Create login page | Give staff a form where they enter their username and password to sign in. | S / Must | Planned | — |
| T12.21 | Create login validation | Show which required login fields need attention before submitting the form. | S / Must | Planned | — |
| T12.22 | Connect login API | Submit the form to the backend and handle successful login or rejected credentials. | M / Must | Planned | — |
| T12.23 | Create auth state | Track the current staff profile in the web app and refresh it when the page reloads. | S / Must | Planned | — |
| T12.24 | Create protected routes | Require a valid staff session before showing protected pages. | S / Must | Planned | — |
| T12.25 | Create role navigation | Show navigation links appropriate to the signed-in staff member’s roles. | S / Must | Planned | — |
| T12.26 | Create logout action | Let staff sign out, clear the displayed profile and return to the public interface. | S / Must | Planned | — |
| T12.27 | Create access denied screen | Explain that the signed-in user lacks permission to open the requested page. | S / Must | Planned | — |
| T12.28 | Test login and expiry states | Check what the user sees on successful login, rejected login and session expiry. | M / Must | Planned | — |

## Teacher classroom UI

Prerequisite from the roadmap — Classroom contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.20 | Create dashboard | Give the teacher a home screen for finding classrooms and starting common actions. | S / Must | Planned | — |
| T13.21 | Create sidebar | Place links to teacher pages in a consistent navigation panel. | S / Must | Planned | — |
| T13.22 | Create classroom list | Show the classrooms returned for the current teacher, including an empty-list state. | S / Must | Planned | — |
| T13.23 | Create classroom card | Summarize one classroom’s title, state and available actions in the list. | S / Must | Planned | — |
| T13.24 | Create classroom form | Collect the settings the teacher needs to create a classroom. | S / Must | Planned | — |
| T13.25 | Add capacity input | Let the teacher specify how many guests the classroom may admit. | M / Must | Planned | — |
| T13.26 | Add admission mode selector | Let the teacher choose between automatic admission and approval of requests. | M / Must | Planned | — |
| T13.27 | Connect create and list APIs | Send classroom creation requests and refresh the list with the saved result. | S / Must | Planned | — |
| T13.28 | Create detail page | Show the selected classroom’s settings, state and available controls. | S / Must | Planned | — |
| T13.29 | Create edit form | Load existing settings into editable fields and save permitted changes. | S / Must | Planned | — |
| T13.30 | Create cancel dialog | Ask the teacher to confirm before cancelling an unstarted classroom. | S / Must | Planned | — |
| T13.31 | Display join code | Show the current code in a form the teacher can read aloud or copy. | M / Must | Planned | — |
| T13.32 | Generate QR | Encode the classroom join link in a QR image guests can scan. | M / Must | Planned | — |
| T13.33 | Create start action | Send the start request and display the state reported by the backend. | S / Must | Planned | — |
| T13.34 | Create end confirmation | Ask the teacher to confirm before ending the class and beginning cleanup. | S / Must | Planned | — |
| T13.35 | Test classroom UI | Exercise creation, editing and lifecycle controls and check that the UI reflects the server’s result. | M / Must | Planned | — |

## Guest and approval UI

Prerequisite from the roadmap — Admission contract; integrate after APIs.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.63 | Create pending request list | Show the teacher which guests are waiting for a decision in this classroom. | S / Must | Planned | — |
| T13.64 | Connect approve action | Send the teacher’s approval to the API and update the request using the confirmed result. | M / Must | Planned | — |
| T13.65 | Connect reject action | Send the rejection to the API and remove the request from the waiting list once confirmed. | M / Must | Planned | — |

## Realtime and basic broadcast

Prerequisite from the roadmap — Admission grants; LiveKit spike.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T13.72 | Update pending list | Refresh the teacher’s waiting list when a request arrives or receives a decision. | M / Must | Planned | — |
| T13.80 | Create preview | Show the teacher the selected screen locally so they can check what will be shared. | S / Must | Planned | — |
| T13.87 | Handle capture cancellation | Handle the teacher dismissing the screen picker and return the controls to a usable state. | M / Must | Planned | — |

## Review and carry-over

Record blockers, decisions, owner acceptance and any task moving to another sprint here.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
