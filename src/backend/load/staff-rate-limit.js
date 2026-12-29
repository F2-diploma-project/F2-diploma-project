// k6: staff rate limit «100 requests a minute per user» (SRS-NFR-SEC-03) under load.
//
// Setup signs in the venue admin, creates CASHIERS cashiers through the API (as a real venue would) and signs them in.
//   1. `limit`  — every cashier at once fires BURST requests back to back at GET /v1/venue/lots:
//                 exactly 100 per cashier must pass, the rest must get 429 with Retry-After; no 5xx.
//   2. `steady` — after the minute window has passed, every cashier works just under the limit
//                 (PER_USER_PER_MIN requests a minute each) for STEADY: none may be limited, p95 ≤ 200 ms.
//
// Run from src/backend/ against a local API only (never a shared server: it creates accounts):
//   k6 run -e SEED_PASSWORD=<admin password> load/staff-rate-limit.js
// Parameters (-e): BASE_URL (http://localhost:3000), ADMIN_LOGIN (admin.maria), CASHIERS (25), BURST (130),
// PER_USER_PER_MIN (90), STEADY (3m). Sign-in is limited to 30 a minute per IP, so keep CASHIERS ≤ 28.
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const ADMIN_LOGIN = __ENV.ADMIN_LOGIN || 'admin.maria';
const PASSWORD = __ENV.SEED_PASSWORD;
const CASHIERS = Number(__ENV.CASHIERS || 25);
const BURST = Number(__ENV.BURST || 130);
const LIMIT = 100;
const PER_USER_PER_MIN = Number(__ENV.PER_USER_PER_MIN || 90);
const STEADY = __ENV.STEADY || '3m';
const CASHIER_PASSWORD = 'load-cashier-pass-2026';

if (!PASSWORD) throw new Error('Pass the admin password: -e SEED_PASSWORD=...');
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE_URL)) throw new Error('BASE_URL must be a local API');

const passed = new Counter('limit_passed_200');
const limited = new Counter('limit_answered_429');
const serverErrors = new Counter('server_errors_5xx');
const steadyLimited = new Counter('steady_answered_429');

export const options = {
  setupTimeout: '3m',
  scenarios: {
    limit: { executor: 'per-vu-iterations', vus: CASHIERS, iterations: 1, exec: 'burst', maxDuration: '50s' },
    steady: {
      executor: 'constant-arrival-rate',
      startTime: '65s', // the burst's minute window is over by then
      rate: CASHIERS * PER_USER_PER_MIN,
      timeUnit: '1m',
      duration: STEADY,
      preAllocatedVUs: CASHIERS,
      exec: 'steady',
    },
  },
  thresholds: {
    limit_passed_200: [`count==${CASHIERS * LIMIT}`],
    limit_answered_429: [`count==${CASHIERS * (BURST - LIMIT)}`],
    'checks{check:429 has Retry-After}': ['rate==1'],
    server_errors_5xx: ['count==0'],
    steady_answered_429: ['count==0'],
    'http_req_duration{scenario:steady}': ['p(95)<200'],
    // Limited answers are cheap: the burst (allowed and refused requests together) stays fast too.
    'http_req_duration{scenario:limit}': ['p(95)<200'],
    'iteration_duration{scenario:limit}': ['max<50000'],
    'checks{check:steady 200}': ['rate==1'],
  },
};

const json = (token) => ({
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  responseCallback: http.expectedStatuses(200, 201, 409, 429),
});

function signIn(login, password) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const r = http.post(`${BASE_URL}/v1/auth/login`, JSON.stringify({ login, password }), { ...json(), tags: { name: 'setup login' } });
    if (r.status === 200) return r.json('access_token');
    if (r.status !== 429) throw new Error(`login ${login} → ${r.status} ${r.body}`);
    sleep(Number(r.headers['Retry-After'] || 10) + 1);
  }
  throw new Error(`login ${login}: still rate limited`);
}

export function setup() {
  const admin = signIn(ADMIN_LOGIN, PASSWORD);
  const logins = Array.from({ length: CASHIERS }, (_, i) => `load.cashier${String(i + 1).padStart(2, '0')}`);
  for (const login of logins) {
    const r = http.post(`${BASE_URL}/v1/venue/staff`, JSON.stringify({ login, display_name: login, password: CASHIER_PASSWORD }), {
      ...json(admin),
      tags: { name: 'setup create cashier' },
    });
    if (r.status !== 201 && r.status !== 409) throw new Error(`create ${login} → ${r.status} ${r.body}`);
  }
  return { tokens: logins.map((login) => signIn(login, CASHIER_PASSWORD)) };
}

function countStatus(r) {
  if (r.status >= 500) serverErrors.add(1);
}

export function burst(data) {
  // One iteration per VU, numbered 0…CASHIERS-1 (VU ids come from a pool shared with `steady`, so not those).
  const token = data.tokens[exec.scenario.iterationInTest];
  for (let i = 0; i < BURST; i += 1) {
    const r = http.get(`${BASE_URL}/v1/venue/lots`, { ...json(token), tags: { name: 'GET /v1/venue/lots (burst)' } });
    countStatus(r);
    if (r.status === 200) passed.add(1);
    if (r.status === 429) {
      limited.add(1);
      check(r, { '429 has Retry-After': (res) => Number(res.headers['Retry-After']) >= 1 });
    }
  }
}

export function steady(data) {
  // Round robin: every cashier gets exactly PER_USER_PER_MIN requests a minute.
  const token = data.tokens[exec.scenario.iterationInTest % data.tokens.length];
  const r = http.get(`${BASE_URL}/v1/venue/lots`, { ...json(token), tags: { name: 'GET /v1/venue/lots (steady)' } });
  countStatus(r);
  if (r.status === 429) steadyLimited.add(1);
  check(r, { 'steady 200': (res) => res.status === 200 });
}
