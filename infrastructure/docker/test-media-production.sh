#!/bin/sh
# Run from any directory. Uses temporary credentials and no host ports.
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
export LIVEKIT_NODE_IP=192.0.2.10
export LIVEKIT_API_KEY=$(openssl rand -hex 16)
export LIVEKIT_API_SECRET=$(openssl rand -hex 32)
export LIVEKIT_REDIS_PASSWORD=$(openssl rand -hex 32)
export GRAFANA_ADMIN_PASSWORD=$(openssl rand -hex 32)
compose() {
  docker compose -p "media-smoke-$$" --env-file /dev/null -f docker-compose.production.yml -f "$tmp/test.yaml" "$@"
}
cleanup() {
  compose down -v
  rm -f "$tmp/test.yaml" "$tmp/privkey.pem" "$tmp/fullchain.pem"
  rmdir "$tmp"
}
cat > "$tmp/test.yaml" <<YAML
services:
  media-redis:
    network_mode: bridge
  livekit:
    network_mode: service:media-redis
  nginx:
    network_mode: service:media-redis
    volumes:
      - $tmp:/etc/classroomcast/tls:ro
  prometheus:
    network_mode: service:media-redis
  grafana:
    network_mode: service:media-redis
YAML
trap cleanup EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -keyout "$tmp/privkey.pem" -out "$tmp/fullchain.pem" 2>/dev/null
docker compose --env-file /dev/null -f docker-compose.production.yml config --quiet
compose up -d --wait --wait-timeout 60
compose exec -T media-redis sh -ec 'unset REDISCLI_AUTH; redis-cli -p 6381 ping | grep -q NOAUTH'
compose exec -T nginx nginx -t
compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
compose exec -T nginx sh -ec '
  wget -qO- --no-check-certificate https://127.0.0.1/ | grep -q OK
  wget -qO- http://127.0.0.1:6789/metrics | grep -q livekit
  for i in $(seq 1 30); do
    if wget -qO- http://127.0.0.1:3000/api/health | grep -q ok &&
       wget -qO- http://127.0.0.1:9090/api/v1/targets | grep -q "\"health\":\"up\""; then
      echo "LiveKit HTTPS, metrics scrape and Grafana health passed"
      exit 0
    fi
    sleep 1
  done
  exit 1
'
