# Nginx

Nginx is the project's production reverse proxy (decision [D31](../../docs/project-management/decision-log.md#11-reverse-proxy)). The development profile also uses Nginx to provide portless HTTPS for devices on the LAN.

| File                              | Used by                             | Purpose                                                                                                                                               |
| --------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nginx.conf`                      | Both                                | Common settings and the WebSocket upgrade map. Access logs are off because LiveKit URLs can contain tokens.                                           |
| `classroomcast.conf`              | Production media stack              | HTTPS and WebSocket signaling for LiveKit. See the [deployment guide](../../docs/development/production-media.md) for TLS, DNS and port requirements. |
| `dev/classroomcast.conf.template` | Development Compose profile `https` | TLS termination on port 443 and proxying to host-run Vite over Docker bridge networking. A per-run token authenticates forwarded-client headers.      |
| `dev/certs/`                      | Development                         | Locally generated certificate and key mounted by the Nginx container. Ignored by Git; never commit them.                                              |

`pnpm dev` runs without Nginx. `pnpm dev:lan` starts the development Nginx profile and publishes host port 443, then runs Vite and the API on the host. Docker Desktop uses `host.docker.internal` to reach Vite; Docker Engine receives the host-gateway mapping. See the [development HTTPS guide](../../docs/development/development-https.md).
