// SRS-NFR-PERF-01: B2C reads (lot feed and lot card) rising to 500 requests a second, p95 ≤ 200 ms.
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, DATA_FILE, READ_P95_MS, TLS_OPTIONS, apiKey, pick } from '../lib/common.js';

const seed = JSON.parse(open(DATA_FILE));
const lots = seed.venues.flatMap((venue) => venue.lots.map((lot) => lot.id));
const PEAK = Number(__ENV.PEAK_RPS || 500);

export const options = {
  ...TLS_OPTIONS,
  scenarios: {
    reads: {
      executor: 'ramping-arrival-rate',
      startRate: 50,
      timeUnit: '1s',
      preAllocatedVUs: 100,
      maxVUs: 600,
      stages: [
        { target: 50, duration: '1m' },
        { target: 200, duration: '30s' },
        { target: 200, duration: '1m' },
        { target: PEAK, duration: '30s' },
        { target: PEAK, duration: '2m' },
      ],
    },
  },
  thresholds: {
    'http_req_duration{name:GET /v1/lots/feed}': [`p(95)<${READ_P95_MS}`],
    'http_req_duration{name:GET /v1/lots/{lotId}}': [`p(95)<${READ_P95_MS}`],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const key = pick(seed.api_keys);
  if (Math.random() < 0.6) {
    const response = http.get(`${BASE_URL}/v1/lots/feed?limit=50`, {
      ...apiKey(key),
      tags: { name: 'GET /v1/lots/feed' },
    });
    check(response, { 'feed 200': (r) => r.status === 200 });
  } else {
    const response = http.get(`${BASE_URL}/v1/lots/${pick(lots)}`, {
      ...apiKey(key),
      tags: { name: 'GET /v1/lots/{lotId}' },
    });
    check(response, { 'lot 200': (r) => r.status === 200 });
  }
}
