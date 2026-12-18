# Development HTTPS through Nginx

**Status:** Maintained. Implemented for development only. Live test results are recorded in [section 6](#6-testing-and-verification); some checks are still pending.

This guide makes ClassroomCast reachable over trusted HTTPS from laptops and phones on the same LAN. Plain `http://localhost:5173` development still works without it. Use HTTPS when a second device must sign in, join a class or watch a broadcast.

HTTPS is needed because the staff and student cookies are always `Secure`, and browsers offer screen capture only in a secure context. Browsers make an exception for `localhost`, but not for a LAN address.

The production certificate and trust strategy is **not** decided here. See [section 7](#7-security-limitations-and-future-hardening).

## 1. Architecture

```mermaid
flowchart LR
  DEVICES["Team laptops and phones"]
  subgraph HOST["Development server, reserved LAN IPv4"]
    NGINX["Nginx container<br/>host network, TCP 443<br/>TLS ends here"]
    VITE["Vite<br/>127.0.0.1:5173"]
    API["NestJS API<br/>127.0.0.1:4000"]
    subgraph LIVEKIT["LiveKit container"]
      SIGNAL["Signaling<br/>TCP 7880"]
      MEDIA["WebRTC media<br/>UDP 7882, TCP 7881 fallback"]
    end
  end
  DEVICES -->|"HTTPS and WSS 443"| NGINX
  NGINX -->|"/"| VITE
  NGINX -->|"/api/"| API
  NGINX -->|"/livekit/"| SIGNAL
  API -->|"LIVEKIT_URL, server-side"| SIGNAL
  DEVICES <-->|"Media, not through Nginx"| MEDIA
```

| Public path | Upstream                 | Carries                                                                             |
| ----------- | ------------------------ | ----------------------------------------------------------------------------------- |
| `/`         | `http://127.0.0.1:5173`  | The web app and Vite's hot module replacement (HMR) WebSocket                       |
| `/api/`     | `http://127.0.0.1:4000`  | The API and Socket.IO (`/api/sessions/socket.io`). The path is passed on unchanged. |
| `/livekit/` | `http://127.0.0.1:7880/` | LiveKit signaling. Nginx removes the `/livekit` prefix.                             |

Nginx decrypts HTTPS and forwards plain HTTP or WebSocket traffic over the server's own loopback interface. The browser sees one origin, so the `SameSite=Strict` cookies work and API requests need no cross-origin access.

Configuration: [classroomcast.dev.conf](../../infrastructure/nginx/dev/classroomcast.dev.conf), [nginx.conf](../../infrastructure/nginx/nginx.conf) and the `nginx` service in [docker-compose.yml](../../infrastructure/docker/docker-compose.yml).

### Signing in and receiving live updates

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Nginx 443
  participant A as NestJS API 4000
  B->>N: HTTPS POST /api/auth/login
  N->>A: HTTP, X-Forwarded-For set to the client address
  A-->>N: 200 and Secure, HttpOnly cookies
  N-->>B: 200 over HTTPS
  B->>N: WSS /api/sessions/socket.io
  N->>A: WebSocket upgrade
  A-->>B: 101 through Nginx when Origin equals WEB_ORIGIN
```

### Starting a broadcast

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Nginx 443
  participant A as NestJS API
  participant L as LiveKit
  B->>N: Request a media grant under /api/
  N->>A: Forward the request
  A-->>B: Token and LIVEKIT_PUBLIC_URL
  B->>N: WSS /livekit/rtc/v1
  N->>L: Signaling on TCP 7880
  L-->>B: LAN media address from LIVEKIT_NODE_IP
  B->>L: WebRTC media on UDP 7882 or TCP 7881, not through Nginx
```

## 2. Design decisions

- **Nginx, not Caddy.** The repository already used Nginx for the production LiveKit proxy, so the team maintains one reverse proxy. Caddy's main advantage, automatic public certificates, does not help a development server on a private address. The decision is [D31](../project-management/decision-log.md#11-reverse-proxy).
- **Separate development and production site files.** Production sends `/` to LiveKit and reads its certificate from `/etc/classroomcast/tls`. Development sends `/` to Vite. Both reuse `nginx.conf`, which holds the WebSocket upgrade map and turns access logs off because LiveKit URLs can contain tokens.
- **A Compose profile named `https`.** Nginx cannot start without a certificate, and most development does not need it. Without `--profile https`, Compose starts the same services as before.
- **Host networking.** Nginx can reach Vite and the API on `127.0.0.1`, and it sees each client's real address. This setup is for a Linux server; Docker Desktop on macOS and Windows handles host networking differently and has not been tested.
- **No redirect from HTTP.** Nginx does not listen on port 80, so always type `https://`.
- **Signaling through Nginx, media direct.** Signaling is a WebSocket, which Nginx can proxy. Media is WebRTC traffic sent to the address in `LIVEKIT_NODE_IP`. A working signaling connection therefore does not prove that media works.

### Two LiveKit URLs

| Variable             | Used by                                            | Development HTTPS value  |
| -------------------- | -------------------------------------------------- | ------------------------ |
| `LIVEKIT_URL`        | The API's own room-service calls and health check  | `ws://localhost:7880`    |
| `LIVEKIT_PUBLIC_URL` | Browsers; the API returns it with each media grant | `wss://<LAN_IP>/livekit` |

When `LIVEKIT_PUBLIC_URL` is unset, browsers receive `LIVEKIT_URL`, as before. Keeping them separate means the API does not have to call LiveKit through Nginx or trust the development CA.

### Client addresses and `TRUST_PROXY`

Student join requests and staff logins are rate-limited by client address. Behind a proxy, every request reaches the API from Nginx's address, so a whole class would share one allowance.

Nginx overwrites `X-Forwarded-For` with the address it sees. With `TRUST_PROXY=loopback`, the API believes that header only when the request arrives from the server's own loopback interface. A LAN device that calls port 4000 directly cannot fake its address this way. A process running on the server itself could.

The default is `false`, which ignores the header. The API accepts no other values.

## 3. Set up the server

Complete the [development quickstart](../../README.md#development-quickstart) first. You also need a Linux server with TCP 443 free, and a LAN address reserved for it in the router.

In this guide, `<LAN_IP>` is that reserved address. Find the current one with `ip -4 addr`, and choose the Wi-Fi or Ethernet interface, not a Docker one. Run all commands from the repository root.

### Install mkcert and create the CA

On Ubuntu or Debian:

```sh
sudo apt install mkcert libnss3-tools
mkcert -install
```

`mkcert -install` creates a development certificate authority (CA) and trusts it on this machine. Restart open browsers afterwards.

### Generate the certificate

```sh
mkdir -p infrastructure/nginx/dev/certs
mkcert -cert-file infrastructure/nginx/dev/certs/dev-cert.pem \
  -key-file infrastructure/nginx/dev/certs/dev-key.pem \
  <LAN_IP> localhost 127.0.0.1 ::1
```

Keep these file names: the Nginx configuration expects them.

### Protect the private keys

| File                                        | What it is                       | Rule                                       |
| ------------------------------------------- | -------------------------------- | ------------------------------------------ |
| `rootCA.pem` in the `mkcert -CAROOT` folder | The public CA certificate        | Copy it to test devices                    |
| `rootCA-key.pem` in the same folder         | The CA private key               | **Never copy, share, upload or commit it** |
| `infrastructure/nginx/dev/certs/`           | The server's certificate and key | Ignored by Git; keep it on the server      |

Anyone with `rootCA-key.pem` can impersonate any website to every device that trusts this CA. Do not start a file server in the `mkcert -CAROOT` folder, because it would offer the key as well.

### Set the environment variables

Change only these variables, and keep everything else in each file.

| File                         | Variable             | Value                    |
| ---------------------------- | -------------------- | ------------------------ |
| `apps/web/.env`              | `VITE_API_URL`       | `/api`                   |
| `apps/web/.env`              | `VITE_LIVEKIT_URL`   | `wss://<LAN_IP>/livekit` |
| `apps/web/.env`              | `DEV_PUBLIC_HOST`    | `<LAN_IP>`               |
| `apps/api/.env`              | `WEB_ORIGIN`         | `https://<LAN_IP>`       |
| `apps/api/.env`              | `LIVEKIT_URL`        | `ws://localhost:7880`    |
| `apps/api/.env`              | `LIVEKIT_PUBLIC_URL` | `wss://<LAN_IP>/livekit` |
| `apps/api/.env`              | `TRUST_PROXY`        | `loopback`               |
| `infrastructure/docker/.env` | `LIVEKIT_NODE_IP`    | `<LAN_IP>`               |

- `VITE_API_URL` needs its leading slash.
- `VITE_LIVEKIT_URL` is only shown on the status page. Broadcasts use `LIVEKIT_PUBLIC_URL`.
- `WEB_ORIGIN` has no port, path or trailing slash. The API compares it exactly with the browser's origin.
- `DEV_PUBLIC_HOST` is read by the Vite configuration only and is not sent to the browser.

### Start the services

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml --profile https up -d
pnpm dev
```

Restart `pnpm dev` after any change to `apps/web/.env` or `apps/api/.env`.

Other devices must be able to reach TCP 443, TCP 7881 and UDP 7882 on the server. If a host firewall is active, allow them from the LAN only. Read [section 7](#7-security-limitations-and-future-hardening) before relying on firewall rules.

Open **`https://<LAN_IP>`** on every device, including the server. It is the only address that works in this mode: at any other address, sign-in and Socket.IO are refused because the origin does not match `WEB_ORIGIN`.

### If the server's address changes

Update every `<LAN_IP>` value in the table above and generate the certificate again. Then recreate the affected containers and restart `pnpm dev`:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml --profile https up -d --force-recreate nginx livekit
```

Devices that already trust the CA do not need to install it again.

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

## 5. Return to plain HTTP development

1. Stop `pnpm dev`, then stop Nginx:

   ```sh
   docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml --profile https stop nginx
   ```

2. Restore these values:

   | File            | Variable             | Value                       |
   | --------------- | -------------------- | --------------------------- |
   | `apps/web/.env` | `VITE_API_URL`       | `http://localhost:4000/api` |
   | `apps/web/.env` | `VITE_LIVEKIT_URL`   | `ws://localhost:7880`       |
   | `apps/web/.env` | `DEV_PUBLIC_HOST`    | Remove the line             |
   | `apps/api/.env` | `WEB_ORIGIN`         | `http://localhost:5173`     |
   | `apps/api/.env` | `LIVEKIT_PUBLIC_URL` | Remove the line             |
   | `apps/api/.env` | `TRUST_PROXY`        | `false`                     |

3. Run `pnpm dev` and open `http://localhost:5173` on the server.

A plain `docker compose … down` does not stop Nginx. Add `--profile https` to include it.

## 6. Testing and verification

### Results

Manual test by the team on one LAN, December 2026. Device models, operating systems and browser versions were not recorded.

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
| Shared audio is heard on the phone                            | **Pending** |
| The selected WebRTC candidate pair has been inspected         | **Pending** |
| Media is confirmed to use the LiveKit media port, not Nginx   | **Pending** |
| Two phones at the same time                                   | **Pending** |
| Rate limits record each phone's own address in the live setup | **Pending** |

Automated tests cover `TRUST_PROXY`, the separate allowance for each forwarded address, and the `LIVEKIT_PUBLIC_URL` fallback. They do not replace the pending live checks.

### Check from the server

```sh
CA="$(mkcert -CAROOT)/rootCA.pem"
curl --cacert "$CA" https://<LAN_IP>/__nginx_health
curl --cacert "$CA" https://<LAN_IP>/api/health
curl --cacert "$CA" https://<LAN_IP>/livekit/
```

| Address           | Expected response | Shows that                      |
| ----------------- | ----------------- | ------------------------------- |
| `/__nginx_health` | 200, `ok`         | Nginx and the certificate work  |
| `/api/health`     | 200, JSON         | Nginx reaches the API           |
| `/livekit/`       | 200, `OK`         | Nginx reaches LiveKit signaling |

Do not use `curl -k`. It hides certificate problems.

### Check in the browser

Use Chrome or Edge DevTools on a laptop.

1. **Secure context.** In the Console, `window.isSecureContext` returns `true` and `location.origin` returns `https://<LAN_IP>`.
2. **Cookies.** Sign in, then open Application → Cookies. `staff_access` has path `/api` and `staff_refresh` has path `/api/auth`. Both show Secure, HttpOnly and SameSite Strict.
3. **WebSockets.** Open Network, filter by WS and reload the page. Each connection below shows status 101.

   | Connection                                | When it appears                              |
   | ----------------------------------------- | -------------------------------------------- |
   | `wss://<LAN_IP>/?token=…`                 | On page load (Vite HMR)                      |
   | `wss://<LAN_IP>/api/sessions/socket.io/…` | On pages with live classroom updates         |
   | `wss://<LAN_IP>/livekit/rtc/…`            | When the teacher shares or a student watches |

4. **Hot reload.** Change some visible text and save. The page updates without a full reload. With the Verbose level turned on, the Console also shows a `[vite] hot updated` message. Undo the change before committing.
5. **Classroom.** Create and start a class as the teacher, join from a phone, admit the student if the class uses manual admission, and share the screen.

### Complete the pending checks

1. **Audio.** Share a browser tab with its audio option turned on, and play sound in it. Confirm it is heard on the phone with the volume up.
2. **Candidate pair.** While sharing, open `chrome://webrtc-internals` on the teacher's laptop. Find the active connection and its selected candidate pair. The remote candidate should be `<LAN_IP>` on UDP 7882, or TCP 7881 if UDP is blocked.
3. **Media path.** For that pair, `bytesSent` should keep rising during the broadcast. Nginx listens only on TCP 443, so a pair on 7882 or 7881 shows that media does not pass through it. Repeat on a receiving device: the remote address is the same and `bytesReceived` rises. An Android phone can be inspected over USB with `chrome://inspect`.
4. **Client addresses.** Run this within a minute of a phone joining, because the counters expire:

   ```sh
   docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml exec redis redis-cli --scan --pattern 'classroomcast:admission:ip:*'
   ```

   The keys should end in the phones' LAN addresses, not `127.0.0.1`.

Record the date, devices and browser versions, then update the results table.

### Troubleshooting

| Symptom                                            | Likely cause and fix                                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| The address times out                              | The server's address changed, TCP 443 is blocked, or the Wi-Fi isolates clients. Compare `ip -4 addr` with `<LAN_IP>`.                            |
| A certificate warning                              | The device does not trust the CA, or the certificate does not list this address. On iOS, check the full-trust switch.                             |
| 502 Bad Gateway on `/` or `/api/`                  | Vite or the API is not running. Start `pnpm dev`.                                                                                                 |
| The Nginx container keeps restarting               | The certificate files are missing, or another program uses TCP 443. Check the `nginx` logs and `sudo ss -ltnp 'sport = :443'`.                    |
| "Blocked request. This host is not allowed"        | `DEV_PUBLIC_HOST` does not match a host name used in the address. Restart `pnpm dev` after changing it.                                           |
| Sign-in returns 403, or Socket.IO is refused       | `WEB_ORIGIN` differs from the address in the browser, or the API was not restarted.                                                               |
| "Cookie has been rejected" in the Console          | The page or API was opened over `http://`.                                                                                                        |
| API requests go to a path such as `/teacher/api/…` | `VITE_API_URL` is missing its leading slash.                                                                                                      |
| Signaling returns 101 but there is no video        | Media is blocked. Check that `LIVEKIT_NODE_IP` is the current address, that UDP 7882 and TCP 7881 are reachable, and that Wi-Fi isolation is off. |
| The page loads but hot reload does not work        | `DEV_PUBLIC_HOST` is not set, or Vite was not restarted.                                                                                          |

## 7. Security limitations and future hardening

**HTTPS through Nginx does not close the other ports.** Devices on the LAN may still bypass Nginx:

| Port               | Service           | Listens on     | Needed by other devices in this setup    |
| ------------------ | ----------------- | -------------- | ---------------------------------------- |
| TCP 443            | Nginx             | All interfaces | Yes                                      |
| TCP 5173           | Vite              | All interfaces | No                                       |
| TCP 4000           | API               | All interfaces | No                                       |
| TCP 7880           | LiveKit signaling | All interfaces | No                                       |
| TCP 7881           | LiveKit media     | All interfaces | Yes, as the fallback when UDP is blocked |
| UDP 7882           | LiveKit media     | All interfaces | Yes                                      |
| TCP 5432, TCP 6380 | PostgreSQL, Redis | Loopback only  | No                                       |

- **Do not rely on UFW alone.** Vite, the API and Nginx are ordinary host listeners, so UFW rules apply to them. Docker publishes the LiveKit ports with its own firewall rules, which may bypass UFW. A UFW rule does not prove that 7880, 7881 or 7882 is blocked; test from another device.
- **Restricting direct access is a separate hardening task.** It could bind Vite, the API and LiveKit signaling to loopback. This setup leaves them open so that existing development workflows keep working.
- **The LiveKit media ports must stay reachable.** Closing them stops video and audio.
- **The development CA is not for production.** Installing a private CA on students' own devices is not practical, and it gives whoever holds the CA key power over those devices.
- **Address changes break this setup.** A new DHCP address no longer matches the certificate, `WEB_ORIGIN` or `LIVEKIT_NODE_IP`. Reserve the address in the router.
- **The Vite development server exposes source code** to anyone who can reach it. Use a trusted LAN only.

### Still undecided

- Production host names, certificates, device trust and renewal: D10, pending.
- The rest of the production stack: D19, pending.
- Local DNS through AdGuard Home, and how the web app and API are packaged and served in production: future work.
