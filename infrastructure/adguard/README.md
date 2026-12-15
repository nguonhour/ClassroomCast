# Standalone AdGuard Home test deployment

**Status:** Prepared for isolated testing; not yet run or integrated with ClassroomCast.

This Compose project runs AdGuard Home separately from
[`infrastructure/docker/docker-compose.yml`](../docker/docker-compose.yml). It does not
change router settings, campus DNS, firewall rules, or the main development stack. Use it
only on a teacher-owned or otherwise authorized isolated test LAN. The selected MVP
topology is described in
[`docs/architecture/deployment-b-mvp.md`](../../docs/architecture/deployment-b-mvp.md).

## Image and network mode

The Compose file pins the official image to `adguard/adguardhome:v1.0.2`, released by
AdGuard on 7 December 2026. The versioned tag was verified in the official release record
and the published Docker image manifest. See the [release notes](https://github.com/AdguardTeam/AdGuardHome/releases/tag/v1.0.2)
and [official Docker guide](https://adguard-dns.io/kb/adguard-home/docker/).

This test uses Docker's default bridge network and publishes DNS only on the configured
mini-PC LAN address. The container listens on port 53. Bridge port publishing can hide
the original client address from AdGuard Home; the official guide identifies host
networking as the way to preserve it. This isolated test is for scope-wide DNS filtering,
not per-device policy. Verify observed client identities before designing any such
integration. Do not switch to host networking without reviewing host port conflicts,
admin-interface exposure, and the effect on the existing DNS resolver.

## Prerequisites and port checks

- An authorized, isolated test router and a Linux mini PC/server on that LAN.
- Docker Engine with the Compose plugin.
- A stable LAN IPv4 address for the mini PC, assigned directly or reserved in the router.
- Permission to bind that address on TCP and UDP port 53.
- SSH access to the mini PC for administration. The AdGuard setup and admin web ports
  are bound to loopback and are not published to the student LAN.

Before starting, inspect host listeners and existing containers:

```sh
sudo ss -lntup
docker ps --format 'table {{.Names}}\t{{.Ports}}'
```

Check whether anything already owns the selected LAN address and port 53. Do not disable
`systemd-resolved`, alter `/etc/resolv.conf`, or stop an existing DNS service just to
make this test start. Resolve any conflict with the host administrator first.

## Prepare and start

From the repository root:

```sh
cp infrastructure/adguard/.env.example infrastructure/adguard/.env
mkdir -p infrastructure/adguard/conf infrastructure/adguard/work
chmod 700 infrastructure/adguard/conf infrastructure/adguard/work
```

Edit `infrastructure/adguard/.env` and set `ADGUARD_DNS_BIND_IP` to the mini PC's actual
stable LAN IPv4 address. Do not use a guessed address or the illustrative addresses in
the architecture document. Keep `.env`, `conf/`, and `work/` private; they are ignored by
Git. Set the AdGuard administrator credentials through its setup interface, not in a
tracked file.

Validate the Compose configuration, then start the standalone service:

```sh
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml config -q
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml pull
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml up -d
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml ps
```

The config and working data persist in `conf/` and `work/`. The official Docker guidance
recommends a custom image for a health check rather than supplying a generic image
health-check probe; this standalone service therefore has no Compose health check.
Verify DNS from a test client instead.

## Initial AdGuard setup

The initial setup interface is container port 3000, published only to host loopback.
From an administrator workstation, open an SSH tunnel:

```sh
ssh -L 3000:127.0.0.1:3000 SSH_USER@MINI_PC_LAN_IP
```

While the tunnel is open, visit `http://127.0.0.1:3000` (or use a browser on the mini
PC itself). In the setup wizard:

1. Set a unique administrator username and password.
2. Set the DNS listener to port 53 on the container's available interface (typically
   `0.0.0.0` inside this bridge-networked container). Do not enter the host's LAN IP as a
   container interface address.
3. Choose upstream resolvers according to the test network owner's policy. No upstream
   provider is selected by this project.
4. Do not enable AdGuard Home as a DHCP server. The router remains the DHCP server.
5. Set the AdGuard admin web listener to all container interfaces on port 80. Compose
   forwards it to host-loopback `ADGUARD_ADMIN_PORT` (default 8080), so it is not
   published on the LAN.
6. Configure a test filtering rule in the AdGuard Home administration interface and
   verify its reported result from a client.

After setup, open the admin interface through a separate SSH tunnel:

```sh
ssh -L 8080:127.0.0.1:8080 SSH_USER@MINI_PC_LAN_IP
```

Then visit `http://127.0.0.1:8080`. Change the tunnel port if
`ADGUARD_ADMIN_PORT` was changed. Do not expose the admin UI or management API to the
student LAN. Protect the local `conf/` and `work/` data; query logs and statistics can
contain sensitive browsing metadata. Configure only the minimum retention needed for
testing; project retention durations remain unresolved under D13.

The configuration is managed through the AdGuard Home UI for this test. If editing
`conf/AdGuardHome.yaml` is necessary, stop the container first: AdGuard Home may
overwrite file edits while running. Keep backups outside the repository and restrict
their access.

## Local DNS and filtering

If needed, add an AdGuard Home DNS rewrite for a local ClassroomCast hostname to the
mini PC's stable LAN address. `classroomcast.home.arpa` is an illustrative name only;
the actual hostname and certificate trust method are unresolved under D10. A DNS rewrite
only makes a name resolve. It does not configure the reverse proxy, issue a trusted TLS
certificate, or make HTTPS work on student devices.

For filtering tests, use a harmless domain that currently resolves and is safe to block
on the isolated test LAN. Record its baseline answer, add a narrowly scoped test rule,
query it again, and verify the blocked result in AdGuard Home's query log. Remove the
test rule and confirm the baseline behavior returns. Avoid testing with a broad category
or a domain needed by the local app, API, signaling, or SFU.

Example DNS checks from an authorized client:

```sh
dig @MINI_PC_LAN_IP ALLOWED_TEST_DOMAIN A
dig +tcp @MINI_PC_LAN_IP ALLOWED_TEST_DOMAIN A
```

Check the resolver shown by the client OS as well as the direct query. Browser Secure DNS
(DNS-over-HTTPS), VPNs, other resolvers, direct IP connections, and cached answers may
bypass a DNS rule. AdGuard Home alone is not device-level enforcement.

## Router DHCP integration

Do not change the router automatically. On the isolated test router only, an authorized
operator may configure DHCP to advertise the mini PC's stable LAN IP as the DNS server.
The router continues to provide client addresses, subnet mask, default gateway, and DHCP
leases; AdGuard Home provides DNS. Renew a test client's DHCP lease and verify its
received DNS server before checking filtering.

If AdGuard Home becomes unavailable, clients may lose name resolution; exact fallback
behavior depends on the client and router. Restore the previous DHCP DNS setting if the
test service cannot be recovered. Advertising AdGuard Home through DHCP does not prevent
clients or browsers from selecting another resolver or using encrypted DNS. Do not apply
this configuration to campus or shared networks without written authorization.

## Lifecycle, backup, and verification

```sh
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml logs --tail=100
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml restart
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml stop
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml start
docker compose --env-file infrastructure/adguard/.env -f infrastructure/adguard/docker-compose.yml down
```

`down` removes the container and its Compose network but leaves the bind-mounted
configuration and working data. Do not use `down -v` as a cleanup shortcut. Review logs
before sharing them; they may contain DNS query details.

For a configuration backup, stop AdGuard Home, archive `conf/` and `work/` to a
restricted location outside the repository, then start the service again. Verify restore
using a separate test copy or a documented recovery window before relying on a backup.
The backup includes sensitive configuration and query data.

Use this checklist and record results rather than assuming success from Compose state:

- [ ] Container starts and stays running.
- [ ] Admin UI is reachable through the SSH tunnel and not from the student LAN.
- [ ] DNS over both UDP and TCP port 53 works from an authorized test client.
- [ ] An allowed test domain resolves while upstream connectivity is available.
- [ ] A blocked test domain is reported as blocked, then works as expected after rule removal.
- [ ] The client uses the advertised resolver; browser Secure DNS is not silently bypassing it.
- [ ] Local app, API, signaling, and media paths remain reachable.
- [ ] Local DNS rewrites still work without WAN; public names are not expected to resolve
      without an available upstream or usable cache.
- [ ] Container and mini-PC restarts preserve configuration and restore DNS service.
- [ ] Router lease renewal advertises the expected DNS address.
- [ ] Unavailability and backup recovery are exercised safely on the isolated network.
- [ ] DNS behavior and resource use are measured at realistic client loads. This does not
      establish 50–150 media-viewer capacity.

## Future ClassroomCast integration

The future Backend API and Enforcement Service are not implemented or connected here.
The backend will own user/scope authorization and durable policy operations; the
Enforcement Service will call supported AdGuard Home and router management interfaces,
preserve and verify owned changes, restore only those changes, and report unresolved
outcomes. DNS queries use TCP/UDP 53; the AdGuard management API is a separate control
plane and must never be exposed to student devices. Network identity, policy scope,
router API support, and safe restoration remain design and authorization questions.
