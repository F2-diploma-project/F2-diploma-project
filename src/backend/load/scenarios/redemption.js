// Pickup by code: a buyer pays (B2C), the venue's cashier looks the code up and hands the order out.
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, DATA_FILE, READ_P95_MS, TLS_OPTIONS, WRITE_P95_MS, apiKey, bearer, loginAll, pick, uuid } from '../lib/common.js';

const seed = JSON.parse(open(DATA_FILE));
const RATE = Number(__ENV.RATE || 10);

export const options = {
  ...TLS_OPTIONS,
  setupTimeout: '3m',
  scenarios: {
    pickups: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: '3m',
      preAllocatedVUs: 30,
      maxVUs: 100,
    },
  },
  thresholds: {
    'http_req_duration{name:POST /v1/venue/redemptions/lookup}': [`p(95)<${READ_P95_MS}`],
    'http_req_duration{name:POST /v1/venue/redemptions}': [`p(95)<${WRITE_P95_MS}`],
    http_req_failed: ['rate<0.01'],
  },
};

export function setup() {
  const cashiers = seed.venues.flatMap((venue) => venue.cashiers.map((login) => ({ login, venue: venue.id })));
  const signedIn = loginAll(cashiers, seed.password);
  return {
    venues: seed.venues.map((venue) => ({
      lots: venue.lots,
      tokens: signedIn.filter((c) => c.venue === venue.id).map((c) => c.token),
    })),
  };
}

export default function (data) {
  const venue = pick(data.venues);
  const lot = pick(venue.lots);
  const orderId = uuid();
  const order = http.post(
    `${BASE_URL}/v1/orders`,
    JSON.stringify({
      order_id: orderId,
      lot_id: lot.id,
      quantity: 1,
      unit_price_minor: lot.price,
      currency: 'UAH',
      purchased_at: new Date().toISOString(),
    }),
    { ...apiKey(pick(seed.api_keys)), tags: { name: 'POST /v1/orders' } },
  );
  if (!check(order, { 'order created': (r) => r.status < 300 })) return;
  const code = order.json('confirmation_code');
  const cashier = bearer(pick(venue.tokens));

  const lookup = http.post(`${BASE_URL}/v1/venue/redemptions/lookup`, JSON.stringify({ confirmation_code: code }), {
    ...cashier,
    tags: { name: 'POST /v1/venue/redemptions/lookup' },
  });
  check(lookup, { 'lookup 200': (r) => r.status === 200 });
  const redeem = http.post(`${BASE_URL}/v1/venue/redemptions`, JSON.stringify({ confirmation_code: code }), {
    ...cashier,
    tags: { name: 'POST /v1/venue/redemptions' },
  });
  check(redeem, { 'redeemed': (r) => r.status === 200 || r.status === 201 });
}
