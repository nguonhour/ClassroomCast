# Development architecture

## Runtime boundaries

| Component    | Development runtime           | Host address                |
| ------------ | ----------------------------- | --------------------------- |
| React + Vite | Developer machine, hot reload | `http://localhost:5173`     |
| NestJS API   | Developer machine, watch mode | `http://localhost:4000/api` |
| PostgreSQL   | Docker                        | `localhost:5432`            |
| LiveKit      | Docker                        | `ws://localhost:7880`       |
| Redis        | Docker                        | `localhost:6380`            |

The web and API are not containerized. This keeps edit/reload cycles local while the stateful and supporting infrastructure runs in Docker. AdGuard Home, Nginx, and the future enforcement adapter are intentionally not part of this initial runtime.

## Workspace setup

Use Node.js 22.12 or later and pnpm 10.34.9, pinned by the root `package.json`. From the repository root, install workspace dependencies with `pnpm install`; start the local web and API development servers with `pnpm dev`. The root `README.md` contains the complete first-time setup, individual workspace commands, and infrastructure workflow.

## Service communication

With `pnpm dev`, open [Swagger UI](http://localhost:4000/api/docs) or download the [OpenAPI JSON](http://localhost:4000/api/docs-json). The development API serves the UI assets locally. The catalogue covers health, staff login, logout, and the current profile. To try staff operations, execute login with your local seeded account, then run the profile or logout request in the same browser.

The [MVP API design](../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf) describes the wider contract, including classroom management, admission, attendance, broadcast, network policy, and Socket.IO events. It proposes `/api/v1` and response envelopes. The local HTTP implementation currently uses `/api` and returns the payload directly. Swagger reflects the running API.

```mermaid
flowchart LR
  WEB["React/Vite on Ubuntu"] -->|"HTTP localhost:4000"| API["NestJS on Ubuntu"]
  API -->|"published host port 5432"| PG
  API -->|"published host port 6380"| REDIS
  API -->|"published host port 7880"| LK
  CLIENT["Classroom devices on LAN"] -->|"TCP 7880 signaling; TCP 7881 fallback"| LK
  CLIENT -->|"UDP 50000-51000 media"| LK
  subgraph DOCKER["Default Compose bridge; DNS names"]
    PG["PostgreSQL: postgres:5432"]
    REDIS["Redis: redis:6379"]
    LK["LiveKit: livekit:7880"]
  end
```

The browser sends API requests to `VITE_API_URL`; the API enables CORS for the configured web origin. The API connects to PostgreSQL using `DATABASE_URL`, to Redis using `REDIS_HOST` and `REDIS_PORT`, and checks the LiveKit HTTP endpoint derived from `LIVEKIT_URL`.

Ubuntu processes connect through published host ports (`localhost:5432`, `localhost:6380`, and `localhost:7880`). Containers on the default Compose bridge network resolve the service names `postgres`, `redis`, and `livekit` through Docker's internal DNS and use container ports `5432`, `6379`, and `7880`. The Redis host mapping is configurable; it does not change the Redis container port.

## LiveKit LAN media

LiveKit advertises `LIVEKIT_NODE_IP`, which must be the Ubuntu host's IPv4 address reachable by classroom devices, not a Docker bridge address. `use_external_ip: false` avoids relying on public STUN discovery for this LAN development setup. The configured ICE range is UDP 50000–51000; TCP 7881 is the ICE fallback and TCP 7880 is signaling. The Compose health check only tests the local HTTP signaling endpoint; it does not prove that media can traverse ICE.

For multi-device tests, set `LIVEKIT_NODE_IP` to the host's LAN address and point browser `VITE_LIVEKIT_URL` to `ws://<host-lan-ip>:7880`. Configure the web/API URLs and CORS origin for that same address as well. Allow TCP 7880/7881 and UDP 50000–51000 through the Ubuntu and network firewalls from the trusted classroom subnet. Docker-published ports may be reachable beyond UFW's normal filtering; verify exposure on the actual host. The TCP database and Redis ports are bound to loopback only.

## Environment responsibilities

- `apps/web/.env`: public browser configuration only (`VITE_API_URL` and `VITE_LIVEKIT_URL`). Vite exposes `VITE_` variables to browser code, so never put credentials here.
- `apps/api/.env`: server-only database, Redis, and LiveKit credentials and runtime configuration, plus `JOIN_CODE_SECRET` (at least 32 characters; generate with `openssl rand -hex 32`), the key for the classroom join-code verifier stored in `ClassroomSession.joinCodeHash`. The API refuses to start without it, and changing it invalidates every active join code. `JOIN_CODE_VALIDITY_MINUTES` (1–1440, default 120) is the default period a join code works after it is issued or replaced; a teacher can choose another period for their class.
- `infrastructure/docker/.env`: credentials and settings used to configure infrastructure containers.

Copy each `.env.example` to `.env`. Real `.env` files are ignored by Git. Checked-in values are local-only examples and must be replaced with managed secrets and environment-specific URLs for production.

## Infrastructure lifecycle

The Compose project name is `classroomcast`. The PostgreSQL volume intentionally reuses the existing external Docker volume `docker_postgres_data` so changing the project name does not orphan or replace the current database. On a fresh machine, create that named volume once with `docker volume create docker_postgres_data`; this does not erase an existing volume. Run `docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d` to start infrastructure. The Redis host port defaults to 6380; keep `REDIS_HOST_PORT` and the API's `REDIS_PORT` aligned if you change it. Use the same Compose file and environment options for status, logs, or shutdown:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml ps
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f postgres
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f redis
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f livekit
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml down
```

`down` preserves the external database volume, and even `down -v` does not remove an external volume. Removing `docker_postgres_data` directly is destructive. Recreate a service after changing its Compose configuration or mounted settings, for example `docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d --force-recreate livekit`. Pull a changed image before recreating it using the same options and `pull <service>`. This project uses prebuilt images and has no Dockerfile, so `--build` is not applicable.

## Production evolution

Production deployment is not established by this development setup. A later design may containerize and deploy the web/API behind a TLS-terminating reverse proxy, provision durable and backed-up PostgreSQL, secure Redis and LiveKit, configure trusted hostnames/certificates and the actual school network media paths, and use an approved secret-management process. AdGuard integration, enforcement authorization, monitoring, recovery, capacity, and operational controls require separate design and approval before production use.
