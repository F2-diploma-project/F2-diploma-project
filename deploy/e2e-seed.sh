#!/usr/bin/env bash
# Test data for the Maestro API flows (src/mobile/.maestro/api/): a test venue with an admin and a cashier,
# one published lot and one B2C order. Prints the order code for the cashier flow.
# Usage (from deploy/, stack running): E2E_PASSWORD=<12+ chars> ./e2e-seed.sh [API base URL, default https://$DOMAIN]
# Safe to run again: existing accounts are reused, a new lot and order are added each time.
set -euo pipefail
cd "$(dirname "$0")"
: "${E2E_PASSWORD:?set E2E_PASSWORD (12+ characters)}"
base="${1:-https://$(grep '^DOMAIN=' .env | cut -d= -f2)}"
compose() { docker compose -f docker-compose.prod.yml ${COMPOSE_EXTRA:+-f "$COMPOSE_EXTRA"} "$@"; }
json() { python3 -c "import sys, json; print(json.load(sys.stdin)$1)"; }

compose run --rm -T -e ADMIN_PASSWORD="$E2E_PASSWORD" api node dist/cli/create-admin.js \
  --login admin.e2e --name "Тест Адміністратор" --venue-name "Тестовий заклад E2E" \
  --venue-address "вул. Тестова, 1, Львів" --lat 49.84 --lng 24.03 > /dev/null 2>&1 || true

login() { curl -fsS -X POST "$base/v1/auth/login" -H 'content-type: application/json' \
  -d "{\"login\":\"$1\",\"password\":\"$E2E_PASSWORD\"}" | json '["access_token"]'; }
token="$(login admin.e2e)"
auth=(-H "authorization: Bearer $token" -H 'content-type: application/json')

curl -sS -o /dev/null -X POST "$base/v1/venue/staff" "${auth[@]}" \
  -d "{\"login\":\"cashier.e2e\",\"display_name\":\"Тест Касир\",\"password\":\"$E2E_PASSWORD\"}"

from="$(date -u -d '+1 hour' +%Y-%m-%dT%H:%M:00Z 2>/dev/null || date -u -v+1H +%Y-%m-%dT%H:%M:00Z)"
to="$(date -u -d '+3 hours' +%Y-%m-%dT%H:%M:00Z 2>/dev/null || date -u -v+3H +%Y-%m-%dT%H:%M:00Z)"
lot="$(curl -fsS -X POST "$base/v1/venue/lots" "${auth[@]}" \
  -d "{\"name\":\"Круасан з маслом\",\"base_price_minor\":4500,\"quantity\":5,\"pickup_from\":\"$from\",\"pickup_to\":\"$to\"}" | json '["id"]')"
curl -fsS -o /dev/null -X POST "$base/v1/venue/lots/$lot/publish" "${auth[@]}"

key="$(compose run --rm -T api node dist/cli/api-key.js create --name e2e-$(date +%s) 2>/dev/null \
  | grep -oE '[A-Za-z0-9_.-]{30,}' | tail -1)"
order_id="$(python3 -c 'import uuid; print(uuid.uuid4())')"
code="$(curl -fsS -X POST "$base/v1/orders" -H "x-api-key: $key" -H 'content-type: application/json' \
  -d "{\"order_id\":\"$order_id\",\"lot_id\":\"$lot\",\"quantity\":2,\"unit_price_minor\":3600,\"currency\":\"UAH\",\"purchased_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}" \
  | json '["confirmation_code"]')"

echo "ADMIN_LOGIN=admin.e2e CASHIER_LOGIN=cashier.e2e CASHIER_NAME=\"Тест Касир\" LOT_NAME=\"Круасан з маслом\" ORDER_CODE=${code//-/}"
