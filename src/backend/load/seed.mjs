// Test data for the load tests, created through the public API like a real venue would do it.
//   node seed.mjs            (from src/backend/load/, stand running, operators created — see README)
// Writes .data/seed.json: staff logins, venue → lots, B2C API keys (at most 2 active, MAX_ACTIVE_KEYS).
// Never run against a real server.
import { mkdir, writeFile } from 'node:fs/promises';

const BASE_URL = process.env.BASE_URL ?? 'https://localhost:8443';
const VENUES = Number(process.env.VENUES ?? 10);
const CASHIERS_PER_VENUE = Number(process.env.CASHIERS_PER_VENUE ?? 2);
const LOTS_PER_VENUE = Number(process.env.LOTS_PER_VENUE ?? 100);
const API_KEYS = Number(process.env.API_KEYS ?? 2);
const OPERATORS = Number(process.env.OPERATORS ?? 1);
const OPERATOR_PASSWORD = process.env.OPERATOR_PASSWORD ?? 'LoadTest-Operator-2026';
const STAFF_PASSWORD = process.env.STAFF_PASSWORD ?? 'LoadTest-Staff-2026';
const RUN = process.env.RUN_ID ?? Date.now().toString(36);

const host = new URL(BASE_URL).hostname;
if (host !== 'localhost' && host !== '127.0.0.1') {
  throw new Error(`seed.mjs creates test venues and keys: refusing to run against ${host}.`);
}
// The stand's certificate for localhost is issued by Caddy's own local CA.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** JSON request; waits out 429 (per-user and per-IP limits stay on during seeding). */
async function call(method, path, { token, body } = {}) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after') ?? 5);
      await sleep((Number.isFinite(retryAfter) ? retryAfter : 5) * 1000 + 200);
      continue;
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text}`);
    return text === '' ? null : JSON.parse(text);
  }
  throw new Error(`${method} ${path}: still rate limited after 20 attempts`);
}

async function login(loginName, password) {
  const result = await call('POST', '/v1/auth/login', { body: { login: loginName, password } });
  return result.access_token;
}

const operators = [];
for (let i = 1; i <= OPERATORS; i += 1) operators.push(await login(`load.operator${i}`, OPERATOR_PASSWORD));

// Kyiv area, spread a little so the venues are not all at one point.
const venueBodies = Array.from({ length: VENUES }, (_, i) => ({
  name: `Навантаження ${RUN} · заклад ${i + 1}`,
  address: `Київ, вул. Тестова, ${i + 1}`,
  latitude: 50.4 + i * 0.005,
  longitude: 30.5 + i * 0.005,
  admin: { display_name: `Адміністратор ${i + 1}`, login: `load.${RUN}.admin${i + 1}`, password: STAFF_PASSWORD },
}));

const venues = await Promise.all(
  venueBodies.map(async (body, i) => {
    const venue = await call('POST', '/v1/platform/venues', { token: operators[i % OPERATORS], body });
    return { id: venue.id, admin: body.admin.login };
  }),
);

const apiKeys = (
  await Promise.all(
    operators.map(async (token, o) => {
      const keys = [];
      for (let k = o; k < API_KEYS; k += OPERATORS) {
        const created = await call('POST', '/v1/platform/api-keys', { token, body: { name: `load ${RUN} #${k + 1}` } });
        keys.push(created.key);
      }
      return keys;
    }),
  )
).flat();

const pickupFrom = new Date(Date.now() - 60_000).toISOString();
const pickupTo = new Date(Date.now() + 6 * 3600_000).toISOString();

for (const [i, venue] of venues.entries()) {
  // Sequential logins: /v1/auth allows 30 a minute from one IP.
  venue.adminToken = await login(venue.admin, STAFF_PASSWORD);
  venue.cashiers = [];
  for (let c = 1; c <= CASHIERS_PER_VENUE; c += 1) {
    const cashier = `load.${RUN}.v${i + 1}.cashier${c}`;
    await call('POST', '/v1/venue/staff', {
      token: venue.adminToken,
      body: { display_name: `Касир ${i + 1}.${c}`, login: cashier, password: STAFF_PASSWORD },
    });
    venue.cashiers.push(cashier);
  }
}

await Promise.all(
  venues.map(async (venue) => {
    venue.lots = [];
    for (let l = 1; l <= LOTS_PER_VENUE; l += 1) {
      const lot = await call('POST', '/v1/venue/lots', {
        token: venue.adminToken,
        body: {
          name: `Набір ${l}`,
          base_price_minor: 5000 + (l % 10) * 500,
          quantity: 1000,
          pickup_from: pickupFrom,
          pickup_to: pickupTo,
          allergens: l % 3 === 0 ? ['gluten'] : [],
        },
      });
      await call('POST', `/v1/venue/lots/${lot.id}/publish`, { token: venue.adminToken });
      venue.lots.push({ id: lot.id, price: lot.base_price_minor });
    }
  }),
);

const data = {
  run: RUN,
  created_at: new Date().toISOString(),
  pickup_to: pickupTo,
  password: STAFF_PASSWORD,
  venues: venues.map(({ id, admin, cashiers, lots }) => ({ id, admin, cashiers, lots })),
  api_keys: apiKeys,
};
await mkdir(new URL('./.data/', import.meta.url), { recursive: true });
await writeFile(new URL('./.data/seed.json', import.meta.url), JSON.stringify(data, null, 2));
process.stdout.write(
  `Готово: ${venues.length} закладів, ${venues.length * (1 + CASHIERS_PER_VENUE)} працівників, ` +
    `${venues.length * LOTS_PER_VENUE} лотів, ${apiKeys.length} ключів → .data/seed.json\n`,
);
