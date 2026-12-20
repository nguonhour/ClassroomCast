# Deployment B — teacher-owned router and ClassroomCast mini PC

**Deployment direction:** User-confirmed for the MVP on 12 December 2026.
**Implementation status:** AdGuard Home has a standalone test Compose definition; no
deployment has been started or network behavior verified.
**Boundary:** This decision selects the MVP physical topology. It does not approve campus
deployment, production sizing, every proposed software component, a router model, or
technical details still tracked in D10, D12, D18, and D19.

## 1. Selected physical deployment

The teacher supplies an isolated Wi-Fi router and a mini PC/server that runs ClassroomCast.
Connect the mini PC to the router by Ethernet where possible. Teacher and student devices
join the teacher-owned Wi-Fi. The router provides Wi-Fi, DHCP, the default gateway, and
DNS-server distribution to clients. A stable mini PC LAN address is required so DHCP
leases, local DNS rewrites, and client URLs continue to point to the same host.

This does not mean that the existing school Ubuntu/Linux server has been selected as the
mini PC or that its suitability has been verified. Inventory, access, capacity, and
whether any school-owned equipment will be used remain open. Campus mode is not part of
this Deployment B setup; any campus-network installation requires a separate approved
scope and written campus IT authorization. This selects the MVP topology without
silently removing broader source obligations for both modes, including CC-017.

## 2. Component responsibilities

The diagram is a target deployment view, not evidence that these services are currently
deployed together. The main development Compose project provides PostgreSQL, Redis, and
LiveKit, plus an optional Nginx proxy for
[development HTTPS](../development/development-https.md); the web and API run on the
developer host. AdGuard Home's separate test deployment is documented in the
[standalone setup guide](../../infrastructure/adguard/README.md).

| Component               | Ownership                              | Responsibility and status                                                                                                                                  |
| ----------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web frontend            | ClassroomCast application              | Teacher and student browser interface; deployment container/configuration not prepared here.                                                               |
| Backend API             | ClassroomCast application              | Authentication, classroom lifecycle, policy authorization, and durable operation state; network enforcement features are not implemented.                  |
| Enforcement Service     | ClassroomCast application              | Future adapter that will execute, verify, and restore authorized network changes; currently a placeholder, not connected to AdGuard Home.                  |
| AdGuard Home            | Third-party service                    | DNS query filtering. Its standalone Compose service is prepared for isolated testing only.                                                                 |
| PostgreSQL              | Third-party service                    | Persistent application records; the current local development service is in the main Compose stack.                                                        |
| Redis                   | Third-party service                    | The current API uses Redis for login throttling and dependency health checks. Production configuration and operational requirements remain subject to D19. |
| SFU (LiveKit)           | Third-party service                    | WebRTC media forwarding; existing local development service is in the main Compose stack.                                                                  |
| Reverse proxy           | Third-party service (Nginx, D31)       | Proposed HTTPS termination and routing to the web/API. A development configuration exists; the production configuration remains subject to D19/D10.        |
| Wi-Fi router            | Physical network device, teacher-owned | Wi-Fi, DHCP, default gateway/routing, and advertising the selected DNS address to clients. No router configuration is included in this repository change.  |
| Mini PC/server          | Physical host                          | Runs local services. Its exact model, IP, resource allocation, and operating system are not selected here.                                                 |
| Teacher/student devices | Network clients                        | Use router DHCP and access the local application and permitted network paths.                                                                              |

Containers are a packaging/runtime choice, not a claim that every container is a
ClassroomCast-developed microservice. The service versions and compatibility matrix remain
subject to D19.

## 3. Logical service deployment

```mermaid
flowchart LR
  TEACHER["Teacher browser"] -->|HTTPS controls and UI| PROXY
  STUDENTS["Student browsers"] -->|HTTPS app access| PROXY
  PROXY["Reverse proxy<br/>Nginx"] --> WEB["Web frontend<br/>ClassroomCast"]
  PROXY --> API["Backend API<br/>ClassroomCast"]
  API -->|persistent operations and policy records| DB[("PostgreSQL")]
  API -->|login throttling and health| REDIS[("Redis")]
  API -->|short-lived media credentials and signaling configuration| SFU["LiveKit SFU"]
  TEACHER -->|screen and supported audio| SFU
  SFU -->|authorized media subscriptions| STUDENTS
  API -.->|future authorized instructions| ENFORCER["Enforcement Service<br/>not implemented"]
  ENFORCER -.->|future management API| AGH["AdGuard Home<br/>DNS filtering"]
  ROUTER["Teacher-owned router<br/>Wi-Fi, DHCP, gateway"] -->|LAN connectivity| HOST["ClassroomCast mini PC"]
  subgraph SERVICES["Proposed services on the mini PC"]
    PROXY
    WEB
    API
    DB
    REDIS
    SFU
    ENFORCER
    AGH
  end
```

The dashed edges are future integration, not current application behavior. The API must
authorize the user and exact enforcement scope and persist the `PolicyLease` and
`PolicyOperation` lifecycle before asking the Enforcement Service to act. The adapter
must preserve prior state, change only what it owns, verify observed effects, and restore
only owned changes. A management API response alone is not proof of effective filtering.
Unverified restoration stays unresolved and recoverable.

## 4. Physical network topology

```mermaid
flowchart TB
  WAN["Optional WAN / upstream DNS"] -->|only when available| ROUTER
  ROUTER["Teacher-owned Wi-Fi router<br/>DHCP and default gateway"]
  ROUTER -->|Ethernet where possible| HOST["Mini PC LAN interface<br/>stable address"]
  TEACHER["Teacher laptop"] -->|Wi-Fi| ROUTER
  STUDENT["Student laptops"] -->|Wi-Fi| ROUTER
  ROUTER -->|DHCP lease: client IP, gateway, DNS = mini PC| STUDENT
  STUDENT -->|DNS UDP/TCP 53| AGH["AdGuard Home<br/>published on mini PC LAN IP"]
  AGH -->|public-name query; WAN required| ROUTER
  STUDENT -->|local HTTPS hostname| PROXY["Nginx on mini PC<br/>TLS trust unresolved"]
  PROXY --> WEB["Local ClassroomCast web/API"]
  STUDENT -->|media path| SFU["Local SFU"]
  subgraph HOSTED["Services on mini PC"]
    AGH
    PROXY
    WEB
    API["Backend API"]
    DB[("PostgreSQL")]
    REDIS
    SFU
    ENFORCER["Enforcement Service"]
  end
```

The addresses below are examples only, from private address space. They are not project
settings and must not be copied without checking the router's existing subnet and
reservations.

| Device or range   | Illustrative address              | Purpose                                                |
| ----------------- | --------------------------------- | ------------------------------------------------------ |
| Router            | `192.168.50.1`                    | Default gateway and DHCP server                        |
| Mini PC           | `192.168.50.10`                   | Stable host address; DNS target distributed to clients |
| Client lease pool | `192.168.50.100`–`192.168.50.220` | Example DHCP pool for teacher/student devices          |

The mini PC address can be configured statically outside the DHCP pool or reserved by
the router. The router's DHCP server assigns each client an address, subnet, gateway,
lease duration, and AdGuard Home DNS address. Clients learn changed DHCP options at
renewal; testing should renew a lease rather than assuming every active client updates
immediately.

For the isolated AdGuard test, Docker publishes TCP and UDP port 53 on the configured
mini PC LAN address. The container remains on a Docker bridge network; AdGuard listens
on its container interface. This makes DNS reachable on the LAN without assuming the
container automatically owns the host IP. In this mode, client source addresses may be
translated by Docker. The official AdGuard Docker guide recommends host networking to
preserve original client IPs; the current test does not promise per-device identity.

## 5. DNS behavior

### Allowed domain

```mermaid
sequenceDiagram
  participant B as Student browser
  participant OS as Client OS resolver
  participant AGH as AdGuard Home
  participant UP as Selected upstream resolver
  B->>OS: Resolve allowed hostname
  OS->>AGH: DNS query to mini PC on port 53
  AGH->>AGH: Evaluate configured filtering rules
  AGH->>UP: Forward allowed public-name query
  UP-->>AGH: DNS response
  AGH-->>OS: Return response
  OS-->>B: Provide resolved address
```

### Blocked domain

```mermaid
sequenceDiagram
  participant B as Student browser
  participant OS as Client OS resolver
  participant AGH as AdGuard Home
  B->>OS: Resolve blocked hostname
  OS->>AGH: DNS query to mini PC on port 53
  AGH->>AGH: Match configured block rule
  AGH-->>OS: Return configured blocking response
  OS-->>B: Resolution is blocked
```

The router distributes AdGuard Home's LAN address as DNS; it does not make filtering
unavoidable. Alternative resolvers, DNS-over-HTTPS, DNS-over-TLS, VPNs, direct IP
connections, and cached answers can bypass DNS filtering. Do not describe AdGuard Home
alone as complete device-level network enforcement. Stronger controls require explicitly
authorized, supported router/gateway behavior.

With WAN disconnected, local services can remain available if their DNS records,
certificates, assets, and media paths are local and provisioned. Public hostnames need an
available upstream or usable cache; public websites are not expected to work offline.
Offline testing must distinguish local service reachability from public DNS and internet
availability.

## 6. HTTPS and local application naming

A local DNS rewrite may map an illustrative hostname such as
`classroomcast.home.arpa` to the mini PC's stable address. The hostname is not approved.
The reverse proxy (Nginx, D31) would route HTTPS requests to the web frontend/API and terminate TLS.
DNS only maps the name to an address; it does not make the certificate trusted.

Portable offline use needs a certificate trust plan that works on classroom devices and
can be renewed without relying on internet connectivity. A publicly trusted certificate
does not automatically solve local name validation, device trust, or offline renewal.
Hostname choice, certificate authority/provisioning, renewal ownership, and browser
compatibility remain unresolved under D10.

## 7. Ports and exposure

The standalone Compose setup publishes only:

| Host listener              | Protocol    | Purpose                                 | Exposure                                           |
| -------------------------- | ----------- | --------------------------------------- | -------------------------------------------------- |
| Mini PC LAN IP `:53`       | TCP and UDP | Plain DNS for authorized test clients   | LAN; firewall limited to the isolated test network |
| `127.0.0.1:3000`           | TCP         | First-run setup UI                      | Host loopback only; access through SSH tunnel      |
| `127.0.0.1:8080` (default) | TCP         | Admin UI forwarded to container port 80 | Host loopback only; access through SSH tunnel      |

The exact admin host ports may be changed in the ignored AdGuard `.env` file. No DHCP,
DoH, DoT/DoQ, DNSCrypt, debug, or publicly exposed management port is configured. The
AdGuard management API is a control-plane interface, distinct from DNS queries; never
make it available to student devices.

Before starting the container, check port 53 and the selected host admin ports for
conflicts. Do not disable the host resolver or edit system DNS configuration as an
unreviewed workaround.

## 8. Future ClassroomCast integration

```mermaid
flowchart LR
  TEACHER["Teacher browser"] -->|authenticated request| API["Backend API"]
  API -->|authorization and durable operation| DB[("ClassroomCast database")]
  API -->|internal authenticated instruction<br/>future| ENF["Enforcement Service"]
  ENF -->|supported management API<br/>future| AGH["AdGuard Home"]
  ENF -.->|router management adapter<br/>future and capability-dependent| ROUTER["Teacher-owned router"]
  CLIENT["Student devices"] -->|DNS queries, not management| AGH
  AGH -->|DNS responses| CLIENT
```

- **Backend API:** authenticates and authorizes the user and exact scope, selects the
  policy version, creates durable lease/operation records, and reports verified or
  unresolved outcomes.
- **Enforcement Service:** accepts only authorized internal instructions; interacts
  with supported AdGuard/router interfaces; preserves and verifies baseline/owned
  changes; restores only owned changes; reports failures without success-shaped
  fallbacks.
- **AdGuard Home:** answers client DNS queries according to its configured rules. Its
  DNS protocol and management interface are separate paths.
- **Router adapter:** depends on the selected router's documented API and authorization.
  No router model, management protocol, or configuration is selected.

Do not expose AdGuard's management interface to the student network. Credentials and
API tokens, if later required, must remain server-side and out of tracked files.
Integration, per-client identity, conflict handling, policy semantics, and restore
verification are not implemented by the standalone test deployment.

## 9. Testing and open decisions

Use the [AdGuard Home verification checklist](../../infrastructure/adguard/README.md#lifecycle-backup-and-verification)
for isolated installation, DNS, access-control, offline, and recovery tests. Measure
DNS behavior from client devices. AdGuard DNS load testing does not establish SFU,
Wi-Fi, or 50–150 viewer capacity; those need their own tests under D12.

Remaining decisions and facts to collect:

- Mini PC model, OS, CPU/RAM/storage/NIC, permissions, backups, and operator.
- Router model/capabilities, subnet, DHCP DNS controls, Wi-Fi coverage, firewall, and
  recovery behavior.
- Confirmed LAN address/reservation and host port availability.
- Approved upstream DNS behavior and local hostname.
- HTTPS trust provisioning and offline renewal under D10.
- Network scope, simultaneous-class semantics, and policy precedence under D06/D07.
- Component compatibility, licensing, production reverse-proxy configuration, and
  production operations under D19.
- Acceptance profile and physical/simulated capacity evidence under D12.
- Written campus IT authorization for any future campus deployment.

No router, campus network, production service, or live ClassroomCast enforcement
integration was changed or tested as part of this design.
