#!/usr/bin/env bash
# Builds the backend image, applies migrations and restarts the stack, then checks the public health endpoint.
# Run on the server from any folder: ~/b2b/deploy/deploy.sh (GitHub Actions runs it after every deploy).
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "deploy/.env is missing: create it once with ./init-env.sh <public IP>" >&2
  exit 1
fi

docker compose -f docker-compose.prod.yml up -d --build --wait --remove-orphans
docker image prune -f > /dev/null

domain="$(grep '^DOMAIN=' .env | cut -d= -f2)"
for attempt in $(seq 1 30); do
  if curl -fsS "https://${domain}/v1/health"; then
    echo
    echo "Deployed: https://${domain}"
    exit 0
  fi
  sleep 5
done
echo "https://${domain}/v1/health did not answer 200" >&2
docker compose -f docker-compose.prod.yml ps -a
exit 1
