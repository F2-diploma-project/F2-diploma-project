// Staff sign-in. Logins are limited to 30 a minute per IP (brute-force protection), so from one machine
// the steady part stays at 12 logins + 12 refreshes a minute; the burst then checks that the limit answers 429, not an error.
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, DATA_FILE, TLS_OPTIONS, jsonHeaders, pick } from '../lib/common.js';

const seed = JSON.parse(open(DATA_FILE));
const staff = seed.venues.flatMap((venue) => [venue.admin, ...venue.cashiers]);

export const options = {
  ...TLS_OPTIONS,
  scenarios: {
    steady: { executor: 'constant-arrival-rate', rate: 12, timeUnit: '1m', duration: '2m', preAllocatedVUs: 5, exec: 'signIn' },
    burst: { executor: 'shared-iterations', vus: 10, iterations: 60, startTime: '2m5s', exec: 'burst' },
  },
  thresholds: {
    'http_req_duration{scenario:steady}': ['p(95)<500'],
    'checks{check:login 200}': ['rate>0.99'],
    'checks{check:limit answers 429 with Retry-After}': ['rate>0.99'],
  },
};

const body = () => JSON.stringify({ login: pick(staff), password: seed.password });

export function signIn() {
  const response = http.post(`${BASE_URL}/v1/auth/login`, body(), { ...jsonHeaders(), tags: { name: 'POST /v1/auth/login' } });
  check(response, { 'login 200': (r) => r.status === 200 });
  if (response.status === 200) {
    const refresh = http.post(`${BASE_URL}/v1/auth/refresh`, JSON.stringify({ refresh_token: response.json('refresh_token') }), {
      ...jsonHeaders(),
      tags: { name: 'POST /v1/auth/refresh' },
    });
    check(refresh, { 'refresh 200': (r) => r.status === 200 });
  }
}

export function burst() {
  const response = http.post(`${BASE_URL}/v1/auth/login`, body(), {
    ...jsonHeaders(),
    tags: { name: 'POST /v1/auth/login (burst)' },
    responseCallback: http.expectedStatuses(200, 429),
  });
  check(response, { 'no server error': (r) => r.status < 500 });
  if (response.status === 429) {
    check(response, { 'limit answers 429 with Retry-After': (r) => r.headers['Retry-After'] !== undefined });
  }
}
