# ClassroomCast

ClassroomCast is a local-network classroom broadcasting and network access management project. The repository currently provides the development foundation and health checks; classroom management, authentication, broadcasting, and network enforcement are not implemented.

## Development quickstart

Prerequisites: Node.js 22.12+, pnpm 10.34.9, Docker Engine, and Docker Compose.

From the repository root:

```sh
pnpm install
cp apps/web/.env.example apps/web/.env
cp apps/api/.env.example apps/api/.env
cp infrastructure/docker/.env.example infrastructure/docker/.env
```

Set `LIVEKIT_NODE_IP` in `infrastructure/docker/.env` to the Ubuntu host's LAN IPv4 address before testing from other devices. Keep real credentials in ignored `.env` files; never put API, database, or LiveKit secrets in `apps/web/.env` or any `VITE_` variable.

Start the supporting services, apply the database migrations, generate Prisma Client and run the web and API applications:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d
pnpm db:migrate:deploy
pnpm db:generate
pnpm db:seed
pnpm dev
```

`pnpm db:seed` creates development-only staff users `sysadmin`, `teacher` and `netadmin` (roles SYS, TCH and NET) with the password from `SEED_USER_PASSWORD` in `apps/api/.env`; it is safe to re-run and refuses to run when `NODE_ENV=production`. `pnpm db:test` checks the database constraints in a rolled-back transaction. To author a new migration, run `pnpm --filter @classroomcast/api db:migrate --create-only` and review the SQL before applying it: Prisma does not track the hand-written CHECK constraints and partial unique indexes listed at the end of the initial migration.

Open <http://localhost:5173>. To stop the infrastructure without removing its data volume:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml down
```

See [development architecture](docs/development/development-architecture.md) for environment responsibilities, service communication, logs, diagnostics, and operational details.

## Run the Playwright staff-session test

Run these commands from the project root (the folder containing `pnpm-lock.yaml`). Complete the dependency and environment setup in the quickstart above. In `apps/api/.env`, point `DATABASE_URL` at your local development database and set `STAFF_JWT_SECRET` to a key generated with `openssl rand -hex 32`.

On first setup, prepare the database and install Chromium:

```sh
pnpm --filter @classroomcast/web exec playwright install chromium
```

Keep PostgreSQL and Redis running. If `pnpm dev` is running for this project, stop it with Ctrl+C in its terminal. Playwright starts its own frontend on port 4173 and API on port 4200. The test creates and removes its own staff account.

```sh
pnpm --filter @classroomcast/web test:e2e
```

To inspect the run afterward, record a trace and open it:

```sh
pnpm --filter @classroomcast/web exec playwright test test/playwright/auth/staff-session.spec.ts --trace on
pnpm --filter @classroomcast/web exec playwright show-trace "$PWD"/apps/web/test-results/*/trace.zip
```

In Trace Viewer, open **Network**. The test calls the API from Chromium. Expect login `200`, profile `200`, logout `204`, then profile `401`. The final response confirms that signing out removed access to the profile.

## Documentation

The maintained documentation index is [docs/README.md](docs/README.md). Root `docs/` is the canonical location for actively maintained project documentation. The v1 and v2 folders are preserved historical sources; consult them for provenance, not as destinations for routine documentation updates.
