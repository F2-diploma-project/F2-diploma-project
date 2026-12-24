// Shared helpers for the k6 load scripts. Paths in open() are relative to the scenario file.
import http from 'k6/http';
import { sleep } from 'k6';

export const BASE_URL = __ENV.BASE_URL || 'https://localhost:8443';
export const DATA_FILE = __ENV.SEED_FILE || '../.data/seed.json';

/** The stand's Caddy certificate for `localhost` comes from its own local CA, so k6 skips the TLS check. */
export const TLS_OPTIONS = { insecureSkipTLSVerify: true };

/** Logins per minute from one IP that /v1/auth allows (ANONYMOUS_AUTH_LIMIT = 30), with a margin. */
const LOGIN_PAUSE_SECONDS = 2.2;

export function jsonHeaders(extra = {}) {
  return { headers: { 'Content-Type': 'application/json', ...extra } };
}

export function bearer(token, extra = {}) {
  return jsonHeaders({ Authorization: `Bearer ${token}`, ...extra });
}

export function apiKey(key, extra = {}) {
  return jsonHeaders({ 'X-Api-Key': key, ...extra });
}

/** Signs in and returns the access token; waits out a 429 (Retry-After), throws on any other failure. */
export function login(login, password) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = http.post(`${BASE_URL}/v1/auth/login`, JSON.stringify({ login, password }), {
      ...jsonHeaders(),
      tags: { name: 'POST /v1/auth/login (setup)' },
    });
    if (response.status === 200) return response.json('access_token');
    if (response.status !== 429) throw new Error(`login ${login} → ${response.status} ${response.body}`);
    sleep(Number(response.headers['Retry-After'] || 10) + 1);
  }
  throw new Error(`login ${login}: still rate limited`);
}

/** Signs in a list of staff one after another, paced under the per-IP login limit. */
export function loginAll(users, password) {
  return users.map((user, index) => {
    if (index > 0 && users.length > 25) sleep(LOGIN_PAUSE_SECONDS);
    return { ...user, token: login(user.login, password) };
  });
}

export function uuid() {
  // RFC 4122 v4 from Math.random: enough for unique order ids in a test run.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** Thresholds of SRS-NFR-PERF-01/02 used by the load scripts. */
export const READ_P95_MS = 200;
export const WRITE_P95_MS = 500;
export const UPLOAD_P95_MS = 1000;
