# Development HTTPS for LAN devices

**Status:** Maintained. `pnpm dev:lan` uses bridge-network Nginx for portless HTTPS on every platform. Server-side checks and physical-device verification are recorded in [section 6](#6-testing-and-verification).

Use this guide to open ClassroomCast on a phone or another laptop.

| You want to                               | Run            | Open                    | Setup needed                                   |
| ----------------------------------------- | -------------- | ----------------------- | ---------------------------------------------- |
| Work on this computer only                | `pnpm dev`     | `http://localhost:5173` | [Quickstart](../../README.md) only             |
| Test from a phone or another computer too | `pnpm dev:lan` | The address it prints   | [One-time setup](#3-set-up-this-computer-once) |

`pnpm dev:lan` detects this computer's LAN address, starts AdGuard and reconciles `classroomcast.test` to that address, then serves `https://classroomcast.test`. It does not edit `.env` files. Clients must use that AdGuard instance as their DNS resolver and trust the mkcert CA. For the previous IP-based workflow use `pnpm dev:lan --ip-mode`.

HTTPS is needed because the staff and student cookies are always `Secure`, and browsers offer screen capture only in a secure context. Browsers make an exception for `localhost`, but not for a LAN address.

The production certificate and trust strategy is **not** decided here. See [section 7](#7-security-limitations-and-future-hardening).

## 1. Architecture

```mermaid
flowchart LR
  DEVICES["Team laptops and phones"]
  subgraph HOST["Development computer and Docker"]
    NGINX["Nginx container<br/>HTTPS, TCP 443<br/>TLS ends here"]
    VITE["Vite on host<br/>HTTP TCP 5173"]
    API["NestJS API<br/>127.0.0.1:4000"]
    subgraph LIVEKIT["LiveKit container"]
      SIGNAL["Signaling<br/>TCP 7880"]
      MEDIA["WebRTC media<br/>UDP 7882, TCP 7881 fallback"]
    end
  end
  DEVICES -->|"HTTPS and WSS, port 443"| NGINX
  NGINX -->|"HTTP via host.docker.internal"| VITE
  VITE -->|"/api/"| API
  VITE -->|"/livekit/"| SIGNAL
  API -->|"LIVEKIT_URL, server-side"| SIGNAL
  DEVICES <-->|"Media, not through Nginx"| MEDIA
```

| Public path | Upstream                                              | Carries                                                                             |
| ----------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `/`         | HTTPS entry point to Vite                             | The web app and Vite's hot module replacement (HMR) WebSocket                       |
| `/api/`     | HTTPS entry point to Vite to `http://127.0.0.1:4000`  | The API and Socket.IO (`/api/sessions/socket.io`). The path is passed on unchanged. |
| `/livekit/` | HTTPS entry point to Vite to `http://127.0.0.1:7880/` | LiveKit signaling. Vite removes the `/livekit` prefix.                              |

Nginx terminates HTTPS on host port 443 and reaches host-run Vite over Docker's bridge using `host.docker.internal`. Vite proxies API and signaling requests over loopback on every platform. The browser sees one origin, so `SameSite=Strict` cookies work and API requests need no cross-origin access.

Configuration: [vite.config.ts](../../apps/web/vite.config.ts), [dev-lan.mjs](../../scripts/dev-lan.mjs), the `nginx` and `livekit` services in [docker-compose.yml](../../infrastructure/docker/docker-compose.yml), and the [development Nginx template](../../infrastructure/nginx/dev/classroomcast.conf.template).

### Signing in and receiving live updates

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Nginx HTTPS 443
  participant V as Vite HTTP 5173
  participant A as NestJS API 4000
  B->>N: HTTPS POST /api/auth/login
  N->>V: HTTP, authenticated forwarded-client headers
  V->>A: HTTP, X-Forwarded-For set to the client address
  A-->>V: 200 and Secure, HttpOnly cookies
  V-->>N: 200
  N-->>B: 200 over HTTPS
  B->>N: WSS /api/sessions/socket.io
  N->>V: WebSocket upgrade
  V->>A: WebSocket upgrade
  A-->>B: 101 through Vite and Nginx when Origin equals WEB_ORIGIN
```

### Starting a broadcast

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Nginx HTTPS 443
  participant V as Vite HTTP 5173
  participant A as NestJS API
  participant L as LiveKit
  B->>N: Request a media grant under /api/
  N->>V: Forward HTTPS request as HTTP
  V->>A: Forward the request
  A-->>B: Token and LIVEKIT_PUBLIC_URL
  B->>N: WSS /livekit/rtc/v1
  N->>V: WebSocket upgrade
  V->>L: Signaling on TCP 7880
  L-->>B: LAN media address from LIVEKIT_NODE_IP
  B->>L: WebRTC media on UDP 7882 or TCP 7881, not through Nginx
```

## 2. Design decisions

- **Use the printed HTTPS address.** Nginx handles HTTPS on port 443 on every platform. Production proxy decisions are recorded in [D31](../project-management/decision-log.md#11-reverse-proxy).
- **One origin for web, API and signaling.** Vite proxies `/api/` and `/livekit/` over loopback, including WebSocket upgrades. WebRTC media still goes directly between the browsers and LiveKit.
- **One command instead of edited files.** The detected IP is used for AdGuard and media; the hostname is used for browser origins and signaling. [dev-lan.mjs](../../scripts/dev-lan.mjs) passes these values at runtime, which takes priority over `.env` files.
- **No HTTP fallback.** Use the printed HTTPS URL on port 443.
- **Signaling through Vite, media direct.** Signaling is a WebSocket, which Vite can proxy. Media is WebRTC traffic sent to the address in `LIVEKIT_NODE_IP`. A working signaling connection therefore does not prove that media works.

### Two LiveKit URLs

| Variable             | Used by                                            | Development HTTPS value            |
| -------------------- | -------------------------------------------------- | ---------------------------------- |
| `LIVEKIT_URL`        | The API's own room-service calls and health check  | `ws://localhost:7880`              |
| `LIVEKIT_PUBLIC_URL` | Browsers; the API returns it with each media grant | `wss://classroomcast.test/livekit` |

When `LIVEKIT_PUBLIC_URL` is unset, browsers receive `LIVEKIT_URL`, as before. Keeping them separate means the API does not have to call LiveKit through Vite or trust the development CA.

### Client addresses and `TRUST_PROXY`

Student join requests and staff logins are rate-limited by client address. Every proxied request reaches the API from loopback, so Vite forwards the browser's socket address.

Nginx overwrites `X-Forwarded-For` with the address it sees and adds a random per-run proxy token. Vite honors that forwarded address only when the token matches, then overwrites the header again before proxying to the API. With `TRUST_PROXY=loopback`, the API believes the Vite header only when the request arrives from the server's own loopback interface. A LAN device that calls port 4000 directly cannot fake its address this way. Docker Desktop may NAT device addresses; the phone test in section 6 must confirm real client IP preservation for rate limits.

The default is `false`, which ignores the header. The API accepts no other values.

## 3. Set up this computer (once)

Complete the [development quickstart](../../README.md#development-quickstart) first. LAN mode needs Docker Engine or Docker Desktop, plus free TCP ports 443, 5173 and 4000.

1. **Install mkcert** using your platform's package manager. For example:

   macOS with Homebrew:

   ```sh
   brew install mkcert nss
   ```

   Ubuntu or Debian:

   ```sh
   sudo apt install mkcert libnss3-tools
   ```

   Windows: install mkcert with Chocolatey or Scoop, then open a terminal where `mkcert` is on `PATH`.

2. **Create a development certificate authority (CA).** This changes what this computer trusts, so `pnpm dev:lan` never does it for you. Restart open browsers afterwards.

   ```sh
   mkcert -install
   ```

3. **Allow the required ports in the firewall**, if one is active: TCP 443, TCP 7881 and UDP 7882. On macOS, allow incoming connections for Docker Desktop when prompted. With UFW on Linux, limit them to your Wi-Fi interface (find its name with `ip -br addr`):

   ```sh
   sudo ufw allow in on <interface> to any port 443,7881 proto tcp
   sudo ufw allow in on <interface> to any port 7882 proto udp
   ```

   On Windows, allow Docker Desktop and Node through Windows Defender Firewall for private networks. A rule for an interface keeps working when the address changes. A rule for one subnet, such as `192.168.1.0/24`, does not. Read [section 7](#7-security-limitations-and-future-hardening) before using a public network.

4. **On macOS with Docker Desktop, let other devices reach port 443.** Open Docker Desktop → Settings → Advanced, turn on **Allow privileged port forwarding to external machines** (some versions call it "Allow privileged port mapping"), and apply. Without it, `127.0.0.1` works but the LAN address resets the connection.

5. **Trust the CA on each phone or laptop** you test with. See [section 4](#4-trust-the-development-ca-on-each-device).

### Protect the private keys

| File                                        | What it is                       | Rule                                       |
| ------------------------------------------- | -------------------------------- | ------------------------------------------ |
| `rootCA.pem` in the `mkcert -CAROOT` folder | The public CA certificate        | Copy it to test devices                    |
| `rootCA-key.pem` in the same folder         | The CA private key               | **Never copy, share, upload or commit it** |
| `infrastructure/nginx/dev/certs/`           | The server's certificate and key | Ignored by Git; keep it on this computer   |

Anyone with `rootCA-key.pem` can impersonate any website to every device that trusts this CA. Do not start a file server in the `mkcert -CAROOT` folder, because it would offer the key as well.

## 4. Trust the development CA on each device

Every device that opens the HTTPS address must trust the CA once. Copy **only `rootCA.pem`**, for example by USB cable or AirDrop. Each server has its own CA, so a device that tests against two servers needs both.

These are the standard steps for each system. They have not all been tested by the team, and menu names vary between versions.

### Linux

On Ubuntu or Debian:

```sh
sudo cp rootCA.pem /usr/local/share/ca-certificates/classroomcast-dev.crt
sudo update-ca-certificates
```

Chrome and Chromium use a separate store (install `libnss3-tools` for `certutil`):

```sh
mkdir -p "$HOME/.pki/nssdb"
certutil -d sql:"$HOME/.pki/nssdb" -A -t "C,," -n classroomcast-dev -i rootCA.pem
```

In Firefox, open Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import, and allow it to identify websites.

### Windows

In a terminal opened as administrator:

```bat
certutil -addstore -f Root rootCA.pem
```

### macOS

```sh
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain rootCA.pem
```

### Android

1. Copy `rootCA.pem` to the phone.
2. In Settings, search for "CA certificate". It is usually under Security → Encryption & credentials → Install a certificate.
3. Choose **CA certificate**, accept the warning and select the file. Android may ask for a screen lock.
4. Use Chrome. Other browsers may not trust a CA installed this way.

### iOS and iPadOS

1. Send `rootCA.pem` to the device and open it.
2. Open Settings → General → VPN & Device Management, and install the downloaded profile.
3. Open Settings → General → About → Certificate Trust Settings, and turn on full trust for the mkcert CA. HTTPS still shows a warning without this step.

### Remove the CA after testing

Remove it from personal devices when testing ends. On the server, `mkcert -uninstall` removes it from the local trust stores but does not delete the key files.

## 5. Run in LAN mode

Stop `pnpm dev` if it is running. Complete AdGuard setup and set `ADGUARD_USERNAME` and `ADGUARD_PASSWORD` in the ignored server-only `apps/api/.env` (or the process environment). These must be the local AdGuard administrator credentials. Never put them in the web environment. Then run:

```sh
pnpm dev:lan
```

The command chooses an eligible local IPv4 address (or asks when several exist), starts AdGuard, reconciles its `classroomcast.test` rewrite, and verifies DNS over UDP and TCP. It creates a certificate for that hostname using the existing mkcert CA if needed, starts the development services, and checks HTTPS locally. The CA must already exist and be trusted on each browser device. The first run requires AdGuard initial setup; use its localhost-only setup UI as described in the [AdGuard guide](../../infrastructure/adguard/README.md).

| Option           | Purpose                                                       |
| ---------------- | ------------------------------------------------------------- |
| `--ip <address>` | Choose an eligible local interface explicitly.                |
| `--ip-mode`      | Keep the previous IP-based workflow without starting AdGuard. |
| `--renew-cert`   | Generate a replacement certificate when needed in IP mode.    |

Press Ctrl+C to stop the applications and Nginx and return LiveKit to its `.env` address. PostgreSQL and Redis remain running. If this command started AdGuard, it stops it; a previously running AdGuard remains running. The DNS rewrite and persistent data remain in place; no volumes are removed.

### DNS on client devices

On an authorized test router, an operator can advertise the laptop's current LAN IP as DNS via DHCP if the router supports it. Otherwise set that address as DNS on each test client. Neither approach is automatic in this project. Renew DHCP leases after a change; confirm IPv6 DNS does not route around AdGuard. VPNs, Android Private DNS and browser Secure DNS can bypass the local resolver. Cached positive or negative responses can delay updates. Do not change shared or campus networks without authorization. If AdGuard is unavailable, devices configured to rely on it may lose DNS resolution.

### When the laptop changes networks

Stop the command, connect to the new LAN and rerun it. The command rebinds AdGuard, updates the rewrite and configures the LiveKit media IP. Client devices must also learn AdGuard's new resolver IP through DHCP or manual configuration; updating the rewrite cannot update their DNS settings. Clear stale DNS caches where needed. A hostname certificate signed by the same trusted CA does not need replacement merely because the IP changed.

Some public networks stop devices from reaching each other. No setting on this computer fixes that. Use a phone hotspot or your own router instead.

## 6. Testing and verification

### Results

Manual test by the team on one LAN, December 2026. Device models, operating systems and browser versions were not recorded. These results came before the cross-platform Vite-based `pnpm dev:lan` and used the earlier Nginx setup.

| Check                                                         | Status      |
| ------------------------------------------------------------- | ----------- |
| The web app loads over HTTPS                                  | Verified    |
| Staff sign-in works                                           | Verified    |
| Staff cookies are stored with `Secure` and `HttpOnly`         | Verified    |
| API requests work through Nginx                               | Verified    |
| The Socket.IO WebSocket returns 101                           | Verified    |
| The Vite HMR WebSocket returns 101 and hot reload works       | Verified    |
| The LiveKit signaling WebSocket returns 101                   | Verified    |
| A phone can open ClassroomCast                                | Verified    |
| A phone can join a classroom                                  | Verified    |
| The teacher's shared screen appears on the phone              | Verified    |
| Shared audio is heard on the phone                            | Verified    |
| The selected WebRTC candidate pair has been inspected         | **Pending** |
| Media is confirmed to use the LiveKit media port, not Nginx   | **Pending** |
| Two phones at the same time                                   | Verified    |
| Rate limits record each phone's own address in the live setup | **Pending** |

Historical test of the earlier Nginx-based `pnpm dev:lan` on one Linux laptop, 18 December 2026. It used a copy of the project on other ports, with headless Chromium on the same laptop, not a phone. The current bridge-network configuration needs its own verification.

| Check                                                                               | Status      |
| ----------------------------------------------------------------------------------- | ----------- |
| `pnpm dev` plays a shared screen with LiveKit at `127.0.0.1`                        | Verified    |
| `pnpm dev:lan` passes sign-in, Secure cookies, HMR, Socket.IO and LiveKit signaling | Verified    |
| `pnpm dev:lan` plays a shared screen; LiveKit logged UDP on its own media port      | Verified    |
| The same checks pass after moving to a second address, with no `.env` change        | Verified    |
| `pnpm dev:lan` with a phone, and on a second real network                           | **Pending** |

Historical direct-Vite LAN smoke test on macOS, 18 December 2026. That implementation printed `https://192.168.0.35:5173` and returned HTTP 200 for `/`, `/join`, `/api/health` and `/livekit/`. It does not verify the current Nginx bridge configuration.

Historical portless Nginx bridge smoke test on macOS, 18 December 2026. `pnpm dev:lan` started successfully and printed `https://192.168.0.35` with no port. Using the local mkcert CA, requests to `/`, `/join`, `/api/health`, `/livekit/` and Nginx's health route all returned HTTP 200. This verifies that earlier run only, not another device or a complete media session.

On 25 December 2026, a macOS Docker Desktop run published Nginx on `0.0.0.0:443` and passed its loopback health check, but requests from the Mac to its own LAN address reset during TLS. The cause was that Docker Desktop was not forwarding ports below 1024 to the LAN address. After turning on the setting in [section 3](#3-set-up-this-computer-once), `/join`, `/api/health` and `/livekit/` returned HTTP 200 through the LAN address from this Mac. The team then reported that, on phones and other devices, the join page opened without a certificate warning, joining a class worked, the shared screen and sound played, and two or more phones worked at the same time. Device models, operating systems and browser versions were not recorded.

| Check                                           | Status   |
| ----------------------------------------------- | -------- |
| Portless HTTPS and certificate validation       | Verified |
| Join page and API health through Nginx and Vite | Verified |
| LiveKit signaling HTTP route                    | Verified |
| Phone CA trust, join flow and media             | Verified |

Automated tests cover `TRUST_PROXY`, the separate allowance for each forwarded address, and the `LIVEKIT_PUBLIC_URL` fallback. They do not replace the pending live checks.

### Check from the server

Use the hostname as the origin. Supply the IP directly to curl for this host-side check, so it does not depend on the laptop’s own DNS settings.

```sh
CA="$(mkcert -CAROOT)/rootCA.pem"
LAN_IP='<LAN_IP>'
curl --cacert "$CA" --resolve "classroomcast.test:443:$LAN_IP" https://classroomcast.test/
curl --cacert "$CA" --resolve "classroomcast.test:443:$LAN_IP" https://classroomcast.test/api/health
curl --cacert "$CA" --resolve "classroomcast.test:443:$LAN_IP" https://classroomcast.test/livekit/
```

| Address       | Expected response | Shows that                             |
| ------------- | ----------------- | -------------------------------------- |
| `/`           | 200, HTML         | Nginx, Vite and the certificate work   |
| `/join`       | 200, HTML         | Join page loads through the proxy      |
| `/api/health` | 200, JSON         | Nginx and Vite reach the API           |
| `/livekit/`   | 200, `OK`         | Nginx and Vite reach LiveKit signaling |

Do not use `curl -k`. It hides certificate problems.

### Check in the browser

Use Chrome or Edge DevTools on a laptop.

1. **Secure context.** In the Console, `window.isSecureContext` returns `true`. `location.origin` is the exact printed HTTPS origin.
2. **Cookies.** Sign in, then open Application → Cookies. `staff_access` has path `/api` and `staff_refresh` has path `/api/auth`. Both show Secure, HttpOnly and SameSite Strict.
3. **WebSockets.** Open Network, filter by WS and reload the page. Each connection below shows status 101.

   | Connection                                    | When it appears                              |
   | --------------------------------------------- | -------------------------------------------- |
   | `wss://<LAN_ORIGIN>/?token=…`                 | On page load (Vite HMR)                      |
   | `wss://<LAN_ORIGIN>/api/sessions/socket.io/…` | On pages with live classroom updates         |
   | `wss://<LAN_ORIGIN>/livekit/rtc/…`            | When the teacher shares or a student watches |

4. **Hot reload.** Change some visible text and save. The page updates without a full reload. With the Verbose level turned on, the Console also shows a `[vite] hot updated` message. Undo the change before committing.
5. **Classroom.** Create and start a class as the teacher, join from a phone, admit the student if the class uses manual admission, and share the screen.

### Complete the pending checks

1. **Audio.** Share a browser tab with its audio option turned on, and play sound in it. Confirm it is heard on the phone with the volume up.
2. **Candidate pair.** While sharing, open `chrome://webrtc-internals` on the teacher's laptop. Find the active connection and its selected candidate pair. The remote candidate should be `<LAN_IP>` on UDP 7882, or TCP 7881 if UDP is blocked.
3. **Media path.** For that pair, `bytesSent` should keep rising during the broadcast. Nginx and Vite proxy web, API and signaling traffic; a pair on 7882 or 7881 shows that media does not pass through them. Repeat on a receiving device: the remote address is the same and `bytesReceived` rises. An Android phone can be inspected over USB with `chrome://inspect`.
4. **Client addresses.** Run this within a minute of a phone joining, because the counters expire:

   ```sh
   docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml exec redis redis-cli --scan --pattern 'classroomcast:admission:ip:*'
   ```

   The keys should end in the phones' LAN addresses, not `127.0.0.1`.

Record the date, devices and browser versions, then update the results table.

### Troubleshooting

`pnpm dev:lan` explains the problems it can detect on this computer. For the rest:

| Symptom                                       | Likely cause and fix                                                                                                                                                                          |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The phone times out                           | It is on another network, the firewall blocks TCP 443, or Wi-Fi isolates devices. Check the firewall rules, then try a hotspot.                                                               |
| Connection reset on macOS                     | Docker Desktop is not forwarding port 443. Turn on the setting in [section 3](#3-set-up-this-computer-once).                                                                                  |
| A certificate warning on the phone            | The phone does not trust the CA. On iOS, check the full-trust switch in [section 4](#ios-and-ipados).                                                                                         |
| The page loads but there is no video          | Media is blocked. Allow UDP 7882 and TCP 7881. If the address changed while LAN mode was running, restart it.                                                                                 |
| Sign-in returns 403, or Socket.IO is refused  | The address in the browser is not the one that was printed.                                                                                                                                   |
| 502 Bad Gateway                               | On Linux/Windows, Nginx cannot reach Vite. On every platform, Vite may not reach the API/LiveKit. Check the terminal output.                                                                  |
| "Cookie has been rejected" in the Console     | The page was opened over `http://` from another device. Use `pnpm dev:lan`.                                                                                                                   |
| `ERR_SSL_PROTOCOL_ERROR`                      | `pnpm dev` serves plain HTTP. Stop it and run `pnpm dev:lan`, then use the exact HTTPS URL it prints.                                                                                         |
| `pnpm dev` signs in with 403, or has no video | `.env` still holds LAN values from an older setup. Restore the localhost values from each `.env.example`, remove `LIVEKIT_PUBLIC_URL`, run `docker compose … up -d`, then restart `pnpm dev`. |

## 7. Security limitations and future hardening

**HTTPS does not close the other ports.** Devices on the LAN may still bypass the web proxy:

| Port               | Service           | Listens on                           | Needed by other devices in this setup    |
| ------------------ | ----------------- | ------------------------------------ | ---------------------------------------- |
| TCP 443            | Nginx HTTPS       | Published by Docker on Linux/Windows | Yes on Linux/Windows                     |
| TCP 5173           | Vite HTTP         | All interfaces                       | Nginx proxies to it                      |
| TCP 4000           | API               | All interfaces                       | No                                       |
| TCP 7880           | LiveKit signaling | All interfaces                       | No, Vite proxies signaling               |
| TCP 7881           | LiveKit media     | All interfaces                       | Yes, as the fallback when UDP is blocked |
| UDP 7882           | LiveKit media     | All interfaces                       | Yes                                      |
| TCP 5432, TCP 6380 | PostgreSQL, Redis | Loopback only                        | No                                       |

- **Do not rely on UFW alone.** Vite and the API are ordinary host listeners, so UFW rules apply to them. Docker-published Nginx and LiveKit ports may not follow UFW filtering in the same way. A UFW rule does not prove that 443, 7880, 7881 or 7882 is blocked; test from another device.
- **Restricting direct access is a separate hardening task.** It could bind Vite, the API and LiveKit signaling to loopback. This setup leaves them open so that existing development workflows keep working. Friends should use the printed HTTPS URL.
- **The LiveKit media ports must stay reachable.** Closing them stops video and audio.
- **The development CA is not for production.** Installing a private CA on students' own devices is not practical, and it gives whoever holds the CA key power over those devices.
- **A network change interrupts LAN mode.** A running session keeps the old address. Follow [the steps for changing networks](#when-the-laptop-changes-networks).
- **The Vite development server exposes source code** to anyone who can reach port 5173. Use a trusted LAN only.

### Still undecided

- Production host names, certificates, device trust and renewal: D10, pending.
- The rest of the production stack: D19, pending.
- Production DNS and how the web app and API are packaged and served: future work. The AdGuard rewrite is a development-only workflow.
