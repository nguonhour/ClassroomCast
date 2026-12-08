# AGENTS.md — ClassroomCast

ClassroomCast is a local-network classroom tool: a teacher shares screen and sound with
50–150 student browsers, admits who joins, and applies website restrictions that are
verified and restored after class. It must work without internet.
Most features are not built yet; the repo is the development foundation.

## Documentation authority
- Start with the root [documentation index](docs/README.md).
- `docs/` is the canonical location for actively maintained project documentation. Create new project docs there and update the canonical copy when implementation changes make it inaccurate.
- Read the relevant canonical requirements, design, database, development, and testing documents before changing a feature.
- Treat `docs/classroomcast_v1/` and `docs/classroomCast_v2/` as preserved historical sources. Consult them for context, but do not use them for routine documentation updates or create competing copies there.
- A document marked Maintained is not necessarily Approved or Implemented. Do not treat proposals, plans, historical material, or unresolved decisions as approval or implementation evidence.
- Check the maintained [decision log](docs/project-management/decision-log.md), [open questions](docs/project-management/open-questions.md), and [database design](docs/database/README.md) before making a decision. Do not resolve an item marked unresolved without approval.

## Repo map
- `apps/web` — React 19, Vite, TypeScript, React Router, Tailwind CSS v4. Port 5173.
- `apps/api` — NestJS + Prisma (PostgreSQL). Port 4000. The Prisma schema is still empty.
- `apps/enforcement` — network enforcement service (placeholder).
- `packages/shared` — TypeScript contracts shared by web and api.
- `infrastructure/docker` — PostgreSQL, Redis and LiveKit for local development.
- `docs` — canonical maintained project, requirements, architecture, database, development, testing, project-management, and source documentation.
- `docs/classroomcast_v1` and `docs/classroomCast_v2` — preserved historical source and review materials.

## Setup and commands
- Node 22.12+ and pnpm 10.34.9 (pinned). Use pnpm, never npm or yarn.
- `pnpm install`, then copy each `.env.example` to `.env` (see README).
- Start services: `docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d`
- `pnpm db:generate`, then `pnpm dev`
- Check your work: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm format:check`
- One app only: `pnpm --filter @classroomcast/web dev` (or `@classroomcast/api`)

## Rules
- Never commit `.env` files or secrets. Never put API or database secrets in `apps/web/.env`
  or any `VITE_` variable — the web env holds public URLs only.
- Local only: no runtime calls to the internet or a CDN (fonts, scripts, APIs).
- Shared types between web and api go in `packages/shared`, not copied into each app.
- Follow `.prettierrc.json` (single quotes, trailing commas) and strict TypeScript.
- Data model: follow `docs/database/detailed-database-design.md`.
  Don't invent tables or fields; flag gaps instead.
- Check the maintained decision log, open questions, and database design for unresolved decisions. Do not decide them in code; mark `TODO(Dxx)` where applicable.

## UX/UI work (required)
Before you design, build, write copy for, or review any user-facing screen, read and follow
`.agents/skills/classroomcast-ux-ui/SKILL.md` and the files in
`.agents/skills/classroomcast-ux-ui/references/`.
- The V1.0 screens in `.agents/skills/classroomcast-ux-ui/references/v1-prototype/` (UI01–UI36,
  map in SKILL.md §1b) are the source of truth for the app. Match their layout, copy and states,
  including every failure state. `references/mvp-prototype/` is the earlier MVP, kept for history.
- Roster and attendance screens need schema change request CR-01
  (`docs/database/cr-01-roster-and-attendance.md`). Don't add those tables until CR-01 is approved.
- The landing page look (`.agents/skills/classroomcast-ux-ui/references/landing/`) is only for
  the landing page. Never use it in the app.
- Use the status labels in SKILL.md §4 exactly. Show class, sharing and network results separately.
- Use only the tokens in `.agents/skills/classroomcast-ux-ui/references/tokens.json` (info is blue `#1D5FA8` since V1.0).
- English only for now. Every UI string goes in a translation file.
- Before you finish, run the review checklist in SKILL.md §9 and report anything that fails.

## Before you finish any task
- Run `pnpm lint` and `pnpm typecheck` for the packages you changed.
- Say what you changed, what you didn't verify, and any decision you had to assume.