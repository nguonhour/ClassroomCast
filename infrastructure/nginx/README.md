# Nginx

Nginx is the project's reverse proxy (decision [D31](../../docs/project-management/decision-log.md#11-reverse-proxy)). Development and production use separate site files and share `nginx.conf`.

| File                         | Used by                              | Purpose                                                                                                                                               |
| ---------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nginx.conf`                 | Both                                 | Common settings and the WebSocket upgrade map. Access logs are off because LiveKit URLs can contain tokens.                                           |
| `classroomcast.conf`         | Production media stack               | HTTPS and WebSocket signaling for LiveKit. See the [deployment guide](../../docs/development/production-media.md) for TLS, DNS and port requirements. |
| `dev/classroomcast.dev.conf` | Development, Compose profile `https` | HTTPS for the web app, API and LiveKit signaling on one address. See the [development HTTPS guide](../../docs/development/development-https.md).      |
| `dev/certs/`                 | Development                          | Locally generated certificate and key. Ignored by Git; never commit them.                                                                             |

Development runs without Nginx unless the `https` profile is used.
