# Ubuntu production media deployment

This single-server deployment serves one portable classroom LAN. It runs LiveKit, a dedicated ephemeral Redis, Nginx, Prometheus and Grafana on Linux host networking. Deploy the web app, API, its own Redis and PostgreSQL separately. The development Compose file remains independent. Both LiveKit instances need TCP 7880 and 7881, so keep them on separate hosts.

## Prepare the server

1. Use Ubuntu Server with Docker Engine and Compose v2. Reserve a wired LAN IPv4 and configure local DNS for a media hostname such as `media.school.example`. Verify DNS and timekeeping with the internet disconnected. The dedicated Nginx listener owns TCP 443. If another proxy already owns 443, integrate the media virtual host into that proxy before deployment.
2. Install the media hostname's certificate chain and private key at `/etc/classroomcast/tls/fullchain.pem` and `/etc/classroomcast/tls/privkey.pem`. Restrict private key access to root. Use a CA trusted by every classroom device and by the API. For a private CA, install its root on managed clients and configure Node's `NODE_EXTRA_CA_CERTS` if necessary. Schedule renewal before expiry.
3. Apply a default-deny inbound firewall policy before startup. Preserve administrator access. Allow TCP 443 for signaling, TCP 7881 for fallback and UDP 50000–60000 for media only from the trusted classroom network. Permit the API to reach HTTPS. Block external access to 7880, 6381, 6789, 9090 and 3000 on IPv4 and IPv6. Ensure the host's ephemeral UDP allocation does not overlap the media range during load testing. Preserve any existing port reservations when tuning Linux.
4. From the repository root, prepare an ignored file with owner-only permissions.

```sh
cd infrastructure/docker
umask 077
cp -n .env.production.example .env.production
chmod 600 .env.production
```

Set the static address and fill each blank using the generation instructions in the example. Keep credentials in the server's secret store or protected environment file. Docker administrators can inspect container environments. Use independent secrets for each service. Grafana uses the password on first initialization only. Rotate it through Grafana for existing volumes.

## Launch

Run the following from `infrastructure/docker` in a clean shell. Exported shell variables can override the file. Keep the production file standalone.

```sh
media_compose() {
  docker compose --env-file .env.production -f docker-compose.production.yml "$@"
}
media_compose config --quiet
media_compose pull
media_compose up -d --pull never --wait --wait-timeout 120
media_compose ps
```

Stage the images before disconnecting from the internet. For an isolated server, transfer matching architecture images with Docker save/load. Review image updates and record tested digests before rollout. The production stack uses host networking as recommended in the [LiveKit deployment guide](https://docs.livekit.io/transport/self-hosting/deployment/). Media bypasses Nginx. See [LiveKit ports](https://docs.livekit.io/transport/self-hosting/ports-firewall/).

Set API `LIVEKIT_URL=wss://media.school.example` and supply the same LiveKit API key and secret. Set the browser build variable `VITE_LIVEKIT_URL=wss://media.school.example` and rebuild. Substitute your actual hostname in both. Serve the application and API over trusted HTTPS with matching web origin settings. Keep all credentials out of Vite. The dedicated Redis on 6381 is for LiveKit coordination only.

## Verify before class

```sh
media_compose exec nginx nginx -t
curl -fsS https://media.school.example/
curl -fsS http://127.0.0.1:9090/-/ready
curl -fsS http://127.0.0.1:3000/api/health
curl -fsSG http://127.0.0.1:9090/api/v1/query --data-urlencode 'query=up{job="livekit"}'
```

Require a value of 1 after the first scrape. Grafana provides the ClassroomCast data source in Explore on localhost port 3000. Use SSH port forwarding for remote administration. Prometheus retains up to 15 days or 2 GB. Check disk space and back up Grafana settings. After certificate rotation, run `media_compose exec nginx nginx -t` followed by `media_compose exec nginx nginx -s reload`.

From a second LAN device verify the trusted hostname, API health and a real screen share with audio. Check the browser's ICE statistics for UDP, test TCP fallback, and confirm explicit class closure disconnects both participants. HTTP health alone cannot verify media transport.

Before accepting 150 guests, compare the range against UDP multiplexing on the same server in separate runs. For the alternate run replace both range fields with `udp_port: 7882`, adjust the firewall and recreate LiveKit during a maintenance window. Use [LiveKit load testing](https://docs.livekit.io/transport/self-hosting/benchmark/) and actual Wi-Fi clients at 10, 50, 100 and 150 subscribers. Hold teacher content, bitrate and duration constant. Record CPU, memory, NIC throughput, dropped frames, packet loss, latency, join failures and reconnects. Restore the chosen configuration and firewall together. This single host has no automatic failover.

## Smoke test and rollback

Run `sh infrastructure/docker/test-media-production.sh` from the repository root with Docker and OpenSSL. It uses a separate Compose project, throwaway credentials, a temporary certificate and a shared container network namespace without published ports. It checks service integration locally. Ubuntu host networking, trusted certificate validation and classroom load still require the target LAN.

For rollback, drain active classes first. Run `media_compose down` without deleting volumes. Restore the previous configuration, credentials, firewall and tested images, then repeat startup and verification. Keep a protected copy of the last working settings outside the repository.
