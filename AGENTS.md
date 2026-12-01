# AGENTS.md — ClassroomCast

ClassroomCast is a local-network classroom tool: a teacher shares screen and sound with
50–150 student browsers, admits who joins, and applies website restrictions that are
verified and restored after class. It must work without internet.
Most features are not built yet; the repo is the development foundation.

## Repo map
- `apps/web` — React 19, Vite, TypeScript, React Router, Tailwind CSS v4. Port 5173.
- `apps/api` — NestJS + Prisma (PostgreSQL). Port 4000. The Prisma schema is still empty.
- `apps/enforcement` — network enforcement service (placeholder).
- `packages/shared` — TypeScript contracts shared by web and api.
- `infrastructure/docker` — PostgreSQL, Redis and LiveKit for local development.
- `classroomCast_v2/docs` — requirements, business rules, workflows (F01–F18), database design.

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
- Data model: follow `classroomCast_v2/docs/03-system-analysis-and-design/database/detailed-database-design.md`.
  Don't invent tables or fields; flag gaps instead.
- Open decisions (D02–D18, Finding 6) are not settled: don't decide them in code; mark `TODO(Dxx)`.

## UX/UI work (required)
Before you design, build, write copy for, or review any user-facing screen, read and follow
`.agents/skills/classroomcast-ux-ui/SKILL.md` and the files in
`.agents/skills/classroomcast-ux-ui/references/`.
- The MVP screens in `.agents/skills/classroomcast-ux-ui/references/mvp-prototype/` are the
  source of truth for the app. Match their layout, copy and states, including every failure state.
- The landing page look (`.agents/skills/classroomcast-ux-ui/references/landing/`) is only for
  the landing page. Never use it in the app.
- Use the status labels in SKILL.md §4 exactly. Show class, sharing and network results separately.
- Use only the tokens in `.agents/skills/classroomcast-ux-ui/references/tokens.json`.
- English only for now. Every UI string goes in a translation file.
- Before you finish, run the review checklist in SKILL.md §9 and report anything that fails.

## Before you finish any task
- Run `pnpm lint` and `pnpm typecheck` for the packages you changed.
- Say what you changed, what you didn't verify, and any decision you had to assume.