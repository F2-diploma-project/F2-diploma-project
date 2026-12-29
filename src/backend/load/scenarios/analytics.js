// Admin analytics with the Redis cache (300 s): the same report served from the cache and built fresh.
//   cache=hit  — summary for day/week/month and the 7-day sales trend: after the first call, from Redis;
//   cache=miss — the sales trend for a period nobody asked for yet: always built from PostgreSQL;
//   cache=none — the shift report, live data by design.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import { BASE_URL, DATA_FILE, READ_P95_MS, TLS_OPTIONS, bearer, loginAll, pick } from '../lib/common.js';

const seed = JSON.parse(open(DATA_FILE));
// 10 admins × 100 requests a minute each (staff limit): stay under it.
const RATE = Number(__ENV.RATE || 12);
const DAY = 24 * 3600 * 1000;

export const options = {
  ...TLS_OPTIONS,
  scenarios: {
    reports: { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: '3m', preAllocatedVUs: 20, maxVUs: 60 },
  },
  thresholds: {
    'http_req_duration{cache:hit}': [`p(95)<${READ_P95_MS}`],
    'http_req_duration{cache:miss}': [`p(95)<${READ_P95_MS}`],
    'http_req_duration{cache:none}': [`p(95)<${READ_P95_MS}`],
    http_req_failed: ['rate<0.01'],
  },
};

const day = (offset) => new Date(Date.now() - offset * DAY).toISOString().slice(0, 10);

/** The n-th distinct (from, to) pair inside the 90-day trend window, so every miss is a new cache key. */
function freshPeriod(n) {
  let left = n;
  for (let length = 1; length <= 90; length += 1) {
    const starts = 91 - length;
    if (left < starts) return { from: day(left + length - 1), to: day(left) };
    left -= starts;
  }
  return { from: day(89), to: day(0) };
}

export function setup() {
  return { admins: loginAll(seed.venues.map((venue) => ({ login: venue.admin })), seed.password).map((a) => a.token) };
}

export default function (data) {
  const n = exec.scenario.iterationInTest;
  const venue = n % data.admins.length;
  const auth = bearer(data.admins[venue]);
  const roll = Math.random();
  let response;
  if (roll < 0.5) {
    const report = pick(['summary?period=day', 'summary?period=week', 'summary?period=month', `sales-trend?from=${day(6)}&to=${day(0)}`]);
    response = http.get(`${BASE_URL}/v1/venue/analytics/${report}`, { ...auth, tags: { name: 'analytics cached', cache: 'hit' } });
  } else if (roll < 0.8) {
    const { from, to } = freshPeriod(Math.floor(n / data.admins.length) + 1);
    response = http.get(`${BASE_URL}/v1/venue/analytics/sales-trend?from=${from}&to=${to}`, {
      ...auth,
      tags: { name: 'analytics fresh', cache: 'miss' },
    });
  } else {
    response = http.get(`${BASE_URL}/v1/venue/analytics/shift-report?date=${day(0)}`, {
      ...auth,
      tags: { name: 'analytics shift report', cache: 'none' },
    });
  }
  check(response, { 'analytics 200': (r) => r.status === 200 });
}
