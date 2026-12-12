# Preparation — Sengkea

Teacher and administrator interface and UX

**Planned window** · 29 November–2 December 2026  
**Team goal** · Review design decisions and establish the local development environment.  
**Assignments** · 5 individual and 3 shared. [Shared checklist](../README.md#shared-preparation)

## Design closure

Prerequisite from the roadmap — T6-T8.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T9.07 | Update teacher mockups | Show the teacher’s path from creating a class to managing guests and ending the session. | M / Must | Planned | — |

## Repository and tools

Prerequisite from the roadmap — T9 scope baseline.

| Task | Deliverable | What you do | Size / priority | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| T11.07 | Configure lint and formatting | Give contributors consistent commands for catching code issues and formatting changes. | S / Must | Tested locally | `apps/web/package.json` lint/format scripts; `pnpm --filter @classroomcast/web lint` and `format:check` pass (merged in #32, `33dd040`). |
| T11.14 | Configure Tailwind | Connect Tailwind to the web build and check that a utility class changes the rendered page. | S / Must | Tested locally | Tailwind CSS v4 `@theme` with V1.0 tokens (`tokens.json`) and offline self-hosted fonts in `apps/web/src/index.css` (#32, `33dd040`). |
| T11.15 | Initialize shadcn/ui | Set up the component library so the team can add consistently styled interface elements. | M / Must | Tested locally | `apps/web/components.json`, `cn()` utility, and accessible UI primitives in `apps/web/src/shared/ui/` (#32, `33dd040`). |
| T11.16 | Create shared layout | Build a common page frame that screens can reuse for navigation and content. | S / Must | Tested locally | Responsive `AppShell` (`248px` desktop sidebar, mobile drawer, silk band, 3px saffron focus rings) in `apps/web/src/shared/layout/app-shell.tsx` (#32, `33dd040`). |

## Review and carry-over

- Local frontend setup verified on Windows (`pnpm`, Docker PostgreSQL + Redis + LiveKit, `apps/web` + `apps/api`).
- Foundation UI setup merged into `develop` in #32; awaiting owner acceptance before marking `Done`.

[Team tracker](../README.md) · [Roadmap](../../plan-in-decade/ClassroomCast_Implementation_Preparation_and_Development_Roadmap.pdf)
