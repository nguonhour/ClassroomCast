# ClassroomCast

ClassroomCast is a local-network classroom broadcasting and network access management project. The current repository includes the initial development foundation; classroom, authentication, broadcasting, and network-enforcement features are not implemented.

## Architecture

- `apps/web`: React, Vite, TypeScript, React Router, and Tailwind CSS, served on port 5173.
- `apps/api`: NestJS and Prisma, served on port 4000.
- `packages/shared`: TypeScript contracts shared by the applications.
- Docker Compose project `classroomcast`: PostgreSQL on localhost:5432, Redis on localhost:6380, LiveKit signaling on TCP 7880, media fallback on TCP 7881, and UDP media on 50000–51000.
- The frontend and API run directly on the developer machine with hot reload. Only infrastructure services run in Docker.

## Prerequisites

- Node.js 22.12 or later.
- pnpm 10.34.9 (the repository pins this version in `package.json`).
- Docker Engine and the Docker Compose plugin.

## Install and configure

From the repository root:

```sh
pnpm install
cp apps/web/.env.example apps/web/.env
cp apps/api/.env.example apps/api/.env
cp infrastructure/docker/.env.example infrastructure/docker/.env
```

The checked-in examples contain development-only values (the LiveKit development secret is long enough to satisfy the server's validation). Keep real credentials in the ignored `.env` files; never put API or database secrets in `apps/web/.env` or any `VITE_` variable. The web environment contains only public service URLs.

Set `LIVEKIT_NODE_IP` in `infrastructure/docker/.env` to the Ubuntu host's LAN IPv4 address before testing from other devices. The sample address is a placeholder.

The existing PostgreSQL data volume is named `docker_postgres_data`. On a fresh machine, create it once before starting Compose with `docker volume create docker_postgres_data`; this safely reuses an existing volume without clearing it.

## Start development

Start PostgreSQL, LiveKit, and Redis:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d
```

Generate the Prisma client and start the frontend and API:

```sh
pnpm db:generate
pnpm dev
```

Open <http://localhost:5173>. Its health check calls the API at <http://localhost:4000/api/health>, which reports PostgreSQL, Redis, and LiveKit connectivity. Start a single app with `pnpm --filter @classroomcast/web dev` or `pnpm --filter @classroomcast/api dev`.

Inspect containers and logs with:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml ps
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f postgres
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f redis
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f livekit
```

Redis defaults to host port 6380 and container port 6379; if you change the host port, update both `REDIS_HOST_PORT` in `infrastructure/docker/.env` and `REDIS_PORT` in `apps/api/.env`. PostgreSQL defaults to host port 5432 and container port 5432; if you change `POSTGRES_HOST_PORT`, update the port in the `DATABASE_URL` in `apps/api/.env` as well. The credentials in `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` must also match that URL.

Stop containers without deleting the PostgreSQL data volume:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml down
```

The external PostgreSQL volume is preserved by `down`; Compose also does not remove an external volume with `down -v`. Removing `docker_postgres_data` directly is destructive and must only be done when intentionally deleting the database.

Recreate LiveKit after changing its Compose or mounted configuration with:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d --force-recreate livekit
```

For a new image, run `docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml pull livekit` first. There are no app Dockerfiles, so `--build` is not used.

## Database commands

The API has a minimal Prisma connection setup and no business models or migrations yet. After defining and reviewing the first data model, create a migration with:

```sh
pnpm --filter @classroomcast/api db:migrate -- --name init
```

Other useful commands are `pnpm db:generate` and `pnpm --filter @classroomcast/api db:studio`.

## Quality checks

```sh
pnpm build
pnpm lint
pnpm typecheck
pnpm format:check
```

## Troubleshooting

- If `/api/health` reports a dependency down, verify the containers with `docker compose ... ps` and inspect their logs.
- If ports 5432, 6380, 7880, 7881, 5173, or 4000 are occupied, stop the conflicting service or change the corresponding local configuration.
- If Prisma reports that its client is not generated, run `pnpm db:generate`.
- For multi-device media tests, use the Ubuntu LAN address in `LIVEKIT_NODE_IP` and `VITE_LIVEKIT_URL`; allow TCP 7880/7881 and UDP 50000–51000 from the trusted LAN. An HTTP health check does not verify the WebRTC media path.
- Local development credentials are not production credentials. Production deployment, TLS, secret management, network policy integration, and operational hardening remain future work.

## Existing project documents

- Current documentation index: [classroomCast_v2/docs/README.md](classroomCast_v2/docs/README.md)
- Teacher-review summary: [classroomCast_v2/teacher_submission/ClassroomCast_Project_Scope_and_Teacher_Summary.pdf](classroomCast_v2/teacher_submission/ClassroomCast_Project_Scope_and_Teacher_Summary.pdf)
- Historical first draft: [classroomcast_v1/](classroomcast_v1/)

## Team

- HENG NGUON HOUR (Project Representative)
- CHANTHA MENGKONG
- BUN SENGLEANG
- HAK SENGKEA
- HONG DYHENGMESA
