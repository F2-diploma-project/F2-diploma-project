// SRS-NFR-PERF-03: 20 photo uploads at the same moment (spike), 202 Accepted with p95 ≤ 1000 ms.
// Recognition itself runs in the worker afterwards (VISION_PROVIDER=fake on the stand: no paid calls).
import http from 'k6/http';
import { check, sleep } from 'k6';
import { BASE_URL, DATA_FILE, TLS_OPTIONS, UPLOAD_P95_MS, loginAll } from '../lib/common.js';

const seed = JSON.parse(open(DATA_FILE));
const image = open(__ENV.IMAGE || '../../../mobile/assets/photos/venue_bakery.jpg', 'b');
const USERS = 20;

export const options = {
  ...TLS_OPTIONS,
  scenarios: {
    // All 20 cashiers press «Сфотографувати вітрину» at the same moment, then again every ~5 s (6 rounds).
    spike: { executor: 'per-vu-iterations', vus: USERS, iterations: 6, maxDuration: '2m' },
  },
  thresholds: {
    'http_req_duration{name:POST /v1/venue/recognition-jobs}': [`p(95)<${UPLOAD_P95_MS}`],
    'checks{check:upload 202}': ['rate>0.99'],
  },
};

export function setup() {
  const cashiers = seed.venues.flatMap((venue) => venue.cashiers.map((login) => ({ login }))).slice(0, USERS);
  return { tokens: loginAll(cashiers, seed.password).map((c) => c.token) };
}

export default function (data) {
  // One cashier per virtual user: a photo, then a pause, as at the counter (staff limit: 100 requests a minute).
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const response = http.post(
    `${BASE_URL}/v1/venue/recognition-jobs`,
    { image: http.file(image, 'vitrina.jpg', 'image/jpeg') },
    { headers: { Authorization: `Bearer ${token}` }, tags: { name: 'POST /v1/venue/recognition-jobs' } },
  );
  check(response, { 'upload 202': (r) => r.status === 202 });
  sleep(5);
}
