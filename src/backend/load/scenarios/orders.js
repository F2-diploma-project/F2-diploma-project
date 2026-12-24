// SRS-NFR-PERF-02: B2C purchase confirmation (POST /v1/orders) at 100 a second, p95 ≤ 500 ms; then the QR.
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, DATA_FILE, READ_P95_MS, TLS_OPTIONS, WRITE_P95_MS, apiKey, pick, uuid } from '../lib/common.js';

const seed = JSON.parse(open(DATA_FILE));
const lots = seed.venues.flatMap((venue) => venue.lots);
const RATE = Number(__ENV.RATE || 100);

export const options = {
  ...TLS_OPTIONS,
  scenarios: {
    orders: {
      executor: 'ramping-arrival-rate',
      startRate: 10,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 300,
      stages: [
        { target: RATE, duration: '1m' },
        { target: RATE, duration: '4m' },
      ],
    },
  },
  thresholds: {
    'http_req_duration{name:POST /v1/orders}': [`p(95)<${WRITE_P95_MS}`],
    'http_req_duration{name:GET /v1/orders/{orderId}/qr}': [`p(95)<${READ_P95_MS}`],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const key = pick(seed.api_keys);
  const lot = pick(lots);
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
    { ...apiKey(key), tags: { name: 'POST /v1/orders' } },
  );
  check(order, { 'order 201': (r) => r.status === 201 || r.status === 200 });
  if (order.status >= 300) return;
  const qr = http.get(`${BASE_URL}/v1/orders/${orderId}/qr`, {
    ...apiKey(key),
    tags: { name: 'GET /v1/orders/{orderId}/qr' },
  });
  check(qr, { 'qr 200': (r) => r.status === 200 });
}
