# Development HTTPS through Nginx

**Status:** Maintained. Implemented for development only. Live test results are recorded in [section 6](#6-testing-and-verification); some checks are still pending.

Use this guide to open ClassroomCast on a phone or another laptop.

| You want to                               | Run            | Open                    | Setup needed                                   |
| ----------------------------------------- | -------------- | ----------------------- | ---------------------------------------------- |
| Work on this computer only                | `pnpm dev`     | `http://localhost:5173` | [Quickstart](../../README.md) only             |
| Test from a phone or another computer too | `pnpm dev:lan` | The address it prints   | [One-time setup](#3-set-up-this-computer-once) |

`pnpm dev:lan` finds this computer's current LAN address and uses it for that run only. It does not edit `.env` files, so nothing needs undoing when you change networks or go back to `pnpm dev`.

HTTPS is needed because the staff and student cookies are always `Secure`, and browsers offer screen capture only in a secure context. Browsers make an exception for `localhost`, but not for a LAN address.

The production certificate and trust strategy is **not** decided here. See [section 7](#7-security-limitations-and-future-hardening).

## 1. Architecture

```mermaid
flowchart LR
  DEVICES["Team laptops and phones"]
  subgraph HOST["Development server, current LAN IPv4"]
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
- **One command instead of edited files.** The LAN address appears in several settings. [dev-lan.mjs](../../scripts/dev-lan.mjs) derives them all from one detected address and passes them as environment variables, which take priority over `.env` files.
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

## 3. Set up this computer (once)

Complete the [development quickstart](../../README.md#development-quickstart) first. LAN mode needs Linux and a free TCP port 443. It has not been tested on macOS or Windows.

1. **Install mkcert.** On Ubuntu or Debian:

   ```sh
   sudo apt install mkcert libnss3-tools
   ```

2. **Create a development certificate authority (CA).** This changes what this computer trusts, so `pnpm dev:lan` never does it for you. Restart open browsers afterwards.

   ```sh
   mkcert -install
   ```

3. **Allow three ports in the firewall**, if one is active: TCP 443, TCP 7881 and UDP 7882. With UFW, limit them to your Wi-Fi interface (find its name with `ip -br addr`):

   ```sh
   sudo ufw allow in on <interface> to any port 443,7881 proto tcp
   sudo ufw allow in on <interface> to any port 7882 proto udp
   ```

   A rule for an interface keeps working when the address changes. A rule for one subnet, such as `192.168.1.0/24`, does not. Read [section 7](#7-security-limitations-and-future-hardening) before using a public network.

4. **Trust the CA on each phone or laptop** you test with. See [section 4](#4-trust-the-development-ca-on-each-device).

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

Stop `pnpm dev` if it is running, then:

```sh
pnpm dev:lan
```

Open the printed address on every device, including this computer. Other addresses, such as `localhost`, cannot sign in while LAN mode is running.

| Option           | Use it when                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `--renew-cert`   | The command says the certificate does not cover this address                               |
| `--ip <address>` | Several networks are connected, such as Wi-Fi and Ethernet. Choose the one your phone uses |

The command:

1. Finds the LAN address, ignoring Docker, virtual machines and VPNs. If it finds several, it stops and lists them.
2. Checks Docker, the `.env` files, the ports and the certificate.
3. Starts the Docker services and recreates LiveKit if its address changed.
4. Starts the web app and API with the values for this address.
5. Waits until every part answers over HTTPS, then prints the address.

Press Ctrl+C to stop. It then returns LiveKit to the address in `infrastructure/docker/.env`, so that `pnpm dev` works, and stops Nginx. If the terminal was closed abruptly, do this yourself:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml --profile https stop nginx
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/docker-compose.yml up -d
```

### When the laptop changes networks

1. Press Ctrl+C, connect to the new network and run `pnpm dev:lan` again. This ends any live broadcast.
2. The first time on a network, it asks you to add `--renew-cert`. The new certificate keeps the old addresses, so returning to an earlier network needs nothing.
3. Open the new address on each device. Devices that already trust the CA do not need it again.

Some public networks stop devices from reaching each other. No setting on this computer fixes that. Use a phone hotspot or your own router instead.

## 6. Testing and verification

### Results

Manual test by the team on one LAN, December 2026. Device models, operating systems and browser versions were not recorded. These results came before `pnpm dev:lan`, with the same Nginx, API and LiveKit setup.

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

Tests of the two commands on one Linux laptop, 18 December 2026. They used a copy of the project on other ports, with headless Chromium on the same laptop, not a phone.

| Check                                                                               | Status      |
| ----------------------------------------------------------------------------------- | ----------- |
| `pnpm dev` plays a shared screen with LiveKit at `127.0.0.1`                        | Verified    |
| `pnpm dev:lan` passes sign-in, Secure cookies, HMR, Socket.IO and LiveKit signaling | Verified    |
| `pnpm dev:lan` plays a shared screen; LiveKit logged UDP on its own media port      | Verified    |
| The same checks pass after moving to a second address, with no `.env` change        | Verified    |
| `pnpm dev:lan` with a phone, and on a second real network                           | **Pending** |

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

`pnpm dev:lan` explains the problems it can detect on this computer. For the rest:

| Symptom                                       | Likely cause and fix                                                                                                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The phone times out                           | It is on another network, the firewall blocks TCP 443, or the Wi-Fi isolates devices. Check the firewall rules, then try a hotspot.                                                                                                         |
| A certificate warning on the phone            | The phone does not trust the CA. On iOS, check the full-trust switch in [section 4](#ios-and-ipados).                                                                                                                                       |
| The page loads but there is no video          | Media is blocked. Allow UDP 7882 and TCP 7881. If the address changed while LAN mode was running, restart it.                                                                                                                               |
| Sign-in returns 403, or Socket.IO is refused  | The address in the browser is not the one that was printed.                                                                                                                                                                                 |
| 502 Bad Gateway                               | The web app or API stopped. Look for an error in the terminal.                                                                                                                                                                              |
| "Cookie has been rejected" in the Console     | The page was opened over `http://` from another device. Use `pnpm dev:lan`.                                                                                                                                                                 |
| `pnpm dev` signs in with 403, or has no video | `.env` still holds LAN values from an older setup. Set `WEB_ORIGIN`, `TRUST_PROXY`, `VITE_LIVEKIT_URL` and `LIVEKIT_NODE_IP` as in each `.env.example`, remove `LIVEKIT_PUBLIC_URL`, run `docker compose … up -d`, then restart `pnpm dev`. |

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
- **A network change interrupts LAN mode.** A running session keeps the old address. Follow [the steps for changing networks](#when-the-laptop-changes-networks).
- **The Vite development server exposes source code** to anyone who can reach it. Use a trusted LAN only.

### Still undecided

- Production host names, certificates, device trust and renewal: D10, pending.
- The rest of the production stack: D19, pending.
- Local DNS through AdGuard Home, and how the web app and API are packaged and served in production: future work.
