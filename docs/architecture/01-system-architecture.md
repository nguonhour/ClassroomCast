# System architecture

**Version:** 0.1 · **Prepared:** 9 November 2026 · **Status:** Proposed review draft; no teacher approval or product test execution claimed.

## 1. Required boundaries and proposed technology

The source requires local services, SFU media delivery, secure browser capture, server-side secrets, actual enforcement verification and recovery. The v1 proposal selected React/Vite/TypeScript, NestJS, SQLite initially, self-hosted LiveKit, AdGuard Home, Caddy and Docker Compose. The subsequent repository setup request specifies React/Vite/TypeScript, NestJS, PostgreSQL with Prisma, LiveKit, Redis and Docker Compose for **local development**; this does not approve a production deployment or a business database schema. Deployment B (teacher-owned router plus ClassroomCast mini PC) is the user-confirmed MVP physical topology; its component compatibility, production configuration and capacity are still subject to D19/D12. AdGuard Home has a standalone test deployment definition, but its ClassroomCast enforcement integration remains future work. See the [Deployment B design](deployment-b-mvp.md) and [AdGuard Home guide](../../infrastructure/adguard/README.md). The existing school Ubuntu/Linux server is not assumed to be the selected mini PC; its suitability and role remain unverified.

## 2. Component diagram

```mermaid
flowchart LR
 T["Teacher browser"] -->|HTTPS controls| APP["Local web and application backend"]
 S["Student browser"] -->|Code and admission| APP
 ADM["Scoped SYS or NET"] -->|Administration| APP
 APP --> DB[("Sessions profiles operations audit")]
 APP -->|Short-lived class-scoped SFU credentials| SFU["Local SFU and media signaling"]
 T -->|Published screen and supported audio| SFU
 SFU -->|Authorized subscriptions| S
 APP --> PM["Policy manager and durable recovery"]
 PM -->|Authorized adapter| EN["Local DNS or gateway enforcement"]
 S -->|Supported network path| EN
 EN -->|When WAN is available| EXT["External services"]
```

## 3. Responsibility and communication

The API runs as one [NestJS modular monolith](../development/backend-modular-monolith.md). The backend owns user/resource authorization and class admission. SFU handles publication and subscriptions; media signaling establishes those connections. Application roster/status events are distinct from media signaling. Policy manager persists operations and requests approved enforcement; it is not itself a guarantee that a client uses that path. Database stores metadata and recovery records, not live video streams.

## 4. State and failure boundaries

Maintain separate class, publication and policy status as defined in [business rules](../requirements/business-rules.md). Participant removal/block and class end require immediate SFU access revocation, verification, and recoverable unresolved status on failure; short-lived credentials are additional protection. Network restoration may remain unresolved independently. SFU failure alone does not restore network rules. WAN loss differs from LAN loss. Reject stale publication actions and do not claim success from an adapter acknowledgment alone.

## 5. Architecture review

Confirm trust provisioning, server capacity, adapter capabilities, network authorization, role boundaries, durable recovery and source-derived tests before acceptance. See [ARCHITECTURE-AND-FLOWS.md](../classroomcast_v1/ARCHITECTURE-AND-FLOWS.md) for original proposal provenance; its coupled class/media state names and fixed retention/pause suggestions are not adopted as confirmed decisions.
