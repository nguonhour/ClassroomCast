# Development architecture

See the [API module map](backend-modular-monolith.md) for NestJS ownership, application lifecycles and the migration inventory.

## Runtime boundaries

| Component    | Development runtime           | Host address                |
| ------------ | ----------------------------- | --------------------------- |
| React + Vite | Developer machine, hot reload | `http://localhost:5173`     |
| NestJS API   | Developer machine, watch mode | `http://localhost:4000/api` |
| PostgreSQL   | Docker                        | `localhost:5432`            |
| LiveKit      | Docker                        | `ws://localhost:7880`       |
| Redis        | Docker                        | `localhost:6380`            |

The web and API are not containerized. This keeps edit/reload cycles local while the stateful and supporting infrastructure runs in Docker. AdGuard Home has a separate, optional [standalone test deployment](../../infrastructure/adguard/README.md); it is not part of the main development stack. The API includes an AdGuard policy adapter, but classroom lifecycle integration is incomplete and operator recovery has not been verified against live AdGuard. For trusted, portless HTTPS from other devices, `pnpm dev:lan` starts the bridge-network Nginx profile on host port 443; Nginx forwards to Vite on port 5173, and Vite proxies API and LiveKit signaling requests. See the [development HTTPS guide](development-https.md).

The MVP adapter writes global configuration on one configured AdGuard instance. Scope selectors do not isolate clients. Apply, restore and reconciliation acquire a durable target ownership row before operation preparation and keep it through verification and finalization. An ambiguous mutation keeps the target unresolved; ownership does not expire automatically. Operator-led recovery of an unresolved target is implemented and tested against a fake AdGuard server and PostgreSQL; it has not been exercised against the live AdGuard test instance (see [AdGuard operator recovery](adguard-operator-recovery.md)). Do not treat this development implementation as verified safe enforcement.

## Workspace setup

Use Node.js 22.12 or later and pnpm 10.34.9, pinned by the root `package.json`. From the repository root, install workspace dependencies with `pnpm install`; start the local web and API development servers with `pnpm dev`. The root `README.md` contains the complete first-time setup, individual workspace commands, and infrastructure workflow.

## Service communication

With `pnpm dev`, open [Swagger UI](http://localhost:4000/api/docs) or download the [OpenAPI JSON](http://localhost:4000/api/docs-json). The development API serves the UI assets locally. The catalogue covers health, staff login, logout, and the current profile. To try staff operations, execute login with your local seeded account, then run the profile or logout request in the same browser.

The [MVP API design](../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf) describes the wider contract, including classroom management, admission, attendance, broadcast, network policy, and Socket.IO events. It proposes `/api/v1` and response envelopes. The local HTTP implementation currently uses `/api` and returns the payload directly. Swagger reflects the running API.

```mermaid
flowchart LR
  CLIENT["Classroom devices on LAN"] -->|"HTTPS 443"| NGINX["Nginx bridge container"]
  NGINX -->|"HTTP 5173 via host.docker.internal"| WEB["React/Vite on developer machine"]
  WEB -->|"/api"| API["NestJS on developer machine:4000"]
  WEB -->|"/livekit"| LK
  API -->|"published host port 5432"| PG
  API -->|"published host port 6380"| REDIS
  API -->|"localhost:7880"| LK
  CLIENT <-->|"TCP 7881 fallback; UDP 7882 media"| LK
  subgraph DOCKER["Default Compose bridge; DNS names"]
    PG["PostgreSQL: postgres:5432"]
    REDIS["Redis: redis:6379"]
    LK["LiveKit: livekit:7880"]
  end
```

The browser sends API requests to `VITE_API_URL`, which is `/api` on the same address as the web app. Vite passes `/api` to the API on port 4000, including the Socket.IO WebSocket. In LAN mode, Nginx terminates HTTPS and forwards requests to Vite; Vite proxies `/livekit` signaling to LiveKit. A per-run token authenticates Nginx's forwarded-client headers at Vite, which strips the token before proxying to the API or LiveKit. The API enables CORS for the configured web origin. It connects to PostgreSQL using `DATABASE_URL`, to Redis using `REDIS_HOST` and `REDIS_PORT`, and checks the LiveKit HTTP endpoint derived from `LIVEKIT_URL`.

Unsafe browser requests must include the exact configured `WEB_ORIGIN`. The API rejects missing or untrusted `Origin` values and unsafe `Sec-Fetch-Site` values for staff, student-admission, and participant operations that change state or set authentication cookies. SameSite cookies are an additional control, not a substitute for origin checks. Development Swagger is trusted only at the API's own `http://localhost:<PORT>` origin; that exception is disabled in production. No non-browser client workflow is currently documented; direct API clients must supply the configured trusted `Origin`.

The API disables Express proxy trust by default (`TRUST_PROXY=false`), so `X-Forwarded-For` is not accepted as a client address. `TRUST_PROXY=loopback` accepts it only from a proxy on the same machine, such as Vite in LAN mode, which overwrites the header. The API accepts no other values. In LAN mode Vite accepts the Nginx-supplied address only when the per-run proxy token matches, then overwrites forwarded headers before proxying to the API. If Docker Desktop rewrites the original device address, rate limits may see the Docker gateway instead; verify from a phone before relying on per-client throttling. If a deployment puts the proxy on another host, add trust only for that proxy's address after validating that it overwrites forwarded headers. Login and student-admission throttling use the resulting client IP; login throttling combines it with a keyed hash of a normalized username, including unknown usernames. Redis failure denies login with a service-unavailable response; the API does not bypass throttling.

Host processes connect through published host ports (`localhost:5432`, `localhost:6380`, and `localhost:7880`). Containers on the default Compose bridge network resolve the service names `postgres`, `redis`, and `livekit` through Docker's internal DNS and use container ports `5432`, `6379`, and `7880`. The Redis host mapping is configurable; it does not change the Redis container port.

## LiveKit LAN media

LiveKit advertises `LIVEKIT_NODE_IP` to browsers for media. The default `127.0.0.1` works for a browser on the same computer. Other devices need the host's LAN IPv4 address, which `pnpm dev:lan` supplies for each run. `use_external_ip: false` avoids relying on public STUN discovery for this LAN development setup. LiveKit multiplexes media on UDP 7882 to avoid reserving a large range of host ports. TCP 7881 is the ICE fallback and TCP 7880 is signaling. The Compose health check only tests the local HTTP signaling endpoint; it does not prove that media can traverse ICE.

For multi-device tests, use `pnpm dev:lan` as described in the [development HTTPS guide](development-https.md). Browsers on other devices need HTTPS to keep the Secure session cookies and to offer screen capture. The guide also lists the ports to allow. Docker-published ports may be reachable beyond UFW's normal filtering; verify exposure on the actual host. The TCP database and Redis ports are bound to loopback only.

## Staff sessions and classroom recovery

Staff session records are visible only to their owning account through `GET /api/auth/sessions`. The response identifies the current session and includes creation, approximate last-activity, absolute-expiry, and status timestamps; it does not expose token material or device fingerprints. `DELETE /api/auth/sessions/{sessionId}` revokes only another session belonging to the authenticated account, is protected by the trusted-origin guard, and revokes its outstanding refresh-token generations. The current session cannot be revoked through this endpoint.

`lastUsedAt` is set at sign-in and updated only when an authenticated request arrives at least five minutes after the preceding update. It is an approximate activity indicator, not an audit trail. Session status is derived as revoked when `revokedAt` is set, expired when `expiresAt` has passed, and active otherwise. No user agent, IP address, or raw credential is persisted for session display.

Terminal sessions and all associated refresh-token hashes are retained for 90 days after the later of expiry and revocation. A local API process performs cleanup at startup and once per day, in batches of 500, deleting child token rows before their session rows. Active sessions are excluded. The `auth_session_cleanup_idx` migration adds an expiry/revocation index for this bounded cleanup query. Apply the migration before deploying the updated API; no session columns or token formats change. This retention window preserves token reuse evidence throughout the session's active period and for 90 days afterward.

The global staff warning appears five minutes before the absolute session deadline, synchronizes through the existing same-origin authentication metadata channel, and recalculates after tab visibility, focus, page restoration, or network recovery. Choosing reauthentication opens the sign-in form and returns to the current authorized route after successful credentials. Reauthentication creates a new session; it does not extend the prior session's eight-hour deadline. At the old deadline, the browser marks the session expired and blocks protected operations. Classroom records are not ended by staff-session expiry; after sign-in, classroom APIs recheck active account, current roles, teacher ownership, and current classroom lifecycle state. Recovery navigates to the existing classroom and does not create one.

The browser sends teacher screen video through LiveKit. The API authorizes publishing and viewing. Run the opt-in LiveKit playback test with `TEST_LIVEKIT=1 pnpm test:e2e --workers=1 --grep T13.83`. Session expiry does not itself terminate a persisted classroom or an existing SFU connection; explicit classroom/media closure continues to use the existing lifecycle operation.

## Environment responsibilities

- `apps/web/.env`: public browser configuration (`VITE_API_URL` and `VITE_LIVEKIT_URL`), which apply to every run. `pnpm dev:lan` passes `DEV_PUBLIC_HOST` and a per-run proxy token to Vite; Nginx mounts the generated TLS certificate. Vite ignores those LAN settings in `.env`, so they cannot affect `pnpm dev`. Vite exposes `VITE_` variables to browser code, so never put credentials here.
- `apps/api/.env`: server-only database, Redis, and LiveKit credentials and runtime configuration, plus `JOIN_CODE_SECRET` (at least 32 characters; generate with `openssl rand -hex 32`), the key for the classroom join-code verifier stored in `ClassroomSession.joinCodeHash`. The API refuses to start without it, and changing it invalidates every active join code. `JOIN_CODE_VALIDITY_MINUTES` (1–1440, default 120) is the default period a join code works after it is issued or replaced; a teacher can choose another period for their class. The optional `LIVEKIT_PUBLIC_URL` is the LiveKit address given to browsers when it differs from the API's own `LIVEKIT_URL`, and `TRUST_PROXY` is described under [service communication](#service-communication).
- `infrastructure/docker/.env`: credentials and settings used to configure infrastructure containers.

Run `pnpm dev:setup` to create each `.env` from its `.env.example` and generate the local secrets. The API and the LiveKit container read different files, so both hold the same `LIVEKIT_API_SECRET`; the command fills in both. Real `.env` files are ignored by Git. Checked-in values are local-only examples and must be replaced with managed secrets and environment-specific URLs for production.

Generate separate random secrets for `STAFF_JWT_SECRET`, `JOIN_CODE_SECRET`, and `LIVEKIT_API_SECRET`; for local development use `openssl rand -hex 32` for each, and keep each value only in its server-side environment file. Do not copy any of these values into `apps/web/.env` or a `VITE_` variable. Production requires high-entropy 256-bit secrets and an explicit HTTPS `WEB_ORIGIN`; provide them through a managed secret store or protected runtime injection, not source control or logs.

### Authentication key rotation

1. Generate a replacement key out of band and store it in the server-side secret manager.
2. Coordinate the deployment window and update the API and any dependent service using the key. Never send key material in tickets, API payloads, or logs.
3. Restart/redeploy the affected service and verify health, login, refresh, and protected routes; remove the old value from the active secret version only after validation.

Rotating `STAFF_JWT_SECRET` invalidates existing staff access JWTs, but opaque refresh tokens remain database-backed and can renew them while their original eight-hour sessions remain active. Participant-session JWTs and deterministic join-request credentials are derived from this key and become invalid/change identity on rotation; admitted students can exchange their still-valid pending cookie again, but a request-key-only retry may no longer map to its original participant. Rotating `JOIN_CODE_SECRET` invalidates all active classroom join codes. Rotating `LIVEKIT_API_SECRET` requires the matching LiveKit and API configuration to change together and invalidates media tokens signed with the old secret; clients need newly issued media tokens to reconnect. These effects must be included in the maintenance notice and recovery plan.

## Infrastructure lifecycle

The Compose project name is `classroomcast`. The PostgreSQL volume intentionally reuses the existing external Docker volume `docker_postgres_data` so changing the project name does not orphan or replace the current database. On a fresh machine, `pnpm dev:setup` creates that volume; it does not change an existing one. Run `docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d` to start infrastructure. The Redis host port defaults to 6380; keep `REDIS_HOST_PORT` and the API's `REDIS_PORT` aligned if you change it. Use the same Compose file and environment options for status, logs, or shutdown:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml ps
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f postgres
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f redis
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml logs -f livekit
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml down
```

These commands leave the LAN Nginx profile stopped. `pnpm dev:lan` starts the `nginx` service itself with per-run proxy settings; do not start it separately.

`down` preserves the external database volume, and even `down -v` does not remove an external volume. Removing `docker_postgres_data` directly is destructive. Recreate a service after changing its Compose configuration or mounted settings, for example `docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d --force-recreate livekit`. Pull a changed image before recreating it using the same options and `pull <service>`. This project uses prebuilt images and has no Dockerfile, so `--build` is not applicable.

## Production evolution

Production deployment is not established by this development setup. Production cookies are Secure and require HTTPS from classroom devices through the trusted local-network endpoint; configure certificates and the trusted reverse proxy before deploying. A later design may containerize and deploy the web/API behind that proxy, provision durable and backed-up PostgreSQL, secure Redis and LiveKit, configure trusted hostnames and the actual school network media paths, and use an approved secret-management process. AdGuard integration, enforcement authorization, monitoring, recovery, capacity, and operational controls require separate design and approval before production use.
