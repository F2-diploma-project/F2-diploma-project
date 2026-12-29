// Mock of the B2B API described in contracts/b2c-contract.yaml, for developing the B2C app (Topic 1)
// without the real backend. Plain Node.js, no dependencies. Data lives in memory and resets on restart.
// Run from the repository root: node contracts/mock/server.mjs   (README.md next to this file explains the rest)

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PHOTOS_DIR = join(HERE, '..', '..', 'src', 'mobile', 'assets', 'photos');
const QR_PNG_BASE64 = readFileSync(join(HERE, 'qr-placeholder.png')).toString('base64');

export const DEFAULT_API_KEY = 'mock-b2c-key';
const VERSION = '0.1.0-mock';
const RATE_LIMIT_PER_MINUTE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// ---------- time: ISO 8601 with the Kyiv offset, as the contract shows (2026-10-10T18:30:00+03:00) ----------

const kyivParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Kyiv',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZoneName: 'longOffset',
});

export function kyivIso(date) {
  const p = Object.fromEntries(kyivParts.formatToParts(date).map((x) => [x.type, x.value]));
  const offset = p.timeZoneName === 'GMT' ? '+00:00' : p.timeZoneName.replace('GMT', '');
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${offset}`;
}

const MINUTE = 60_000;

// ---------- demo data ----------

const VENUES = {
  bakery: {
    id: '6e5f4a3b-2c1d-4e0f-9a8b-7c6d5e4f3a2b',
    name: 'Пекарня «Жито»',
    address: 'Київ, вул. Велика Васильківська, 72',
    location: { lat: 50.4305, lng: 30.517 },
  },
  cafe: {
    id: '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
    name: 'Кав’ярня «Зерно»',
    address: 'Київ, вул. Хрещатик, 10',
    location: { lat: 50.4475, lng: 30.5222 },
  },
  canteen: {
    id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    name: 'Їдальня «Смаколик»',
    address: 'Київ, просп. Берестейський, 37',
    location: { lat: 50.4501, lng: 30.4497 },
  },
};

/** Fixed ids, so the README examples work after every restart. */
export const LOT_IDS = {
  croissant: '3f2b8c1e-9a4d-4e7b-b1c2-5d6e7f8a9b0c',
  bundle: '8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d',
  syrnyk: '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f',
  quiche: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a',
  bread: '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b',
  surprise: '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  lemonadeSoldOut: '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c',
  coffeeWithdrawn: '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d',
  lunchClosed: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5e',
};

function photo(baseUrl, lotId, file) {
  return `${baseUrl}/v1/media/lots/${lotId}/${file}`;
}

function buildLots(now, baseUrl) {
  // Pickup tonight: from the next half hour for three hours.
  const from = new Date(Math.ceil((now.getTime() + MINUTE) / (30 * MINUTE)) * 30 * MINUTE);
  const to = new Date(from.getTime() + 180 * MINUTE);
  const at = (minutesAgo) => kyivIso(new Date(now.getTime() - minutesAgo * MINUTE));
  const pickup = { pickup_from: kyivIso(from), pickup_to: kyivIso(to) };
  // «Знижка до закриття»: no step applied and no next step, unless a lot says otherwise.
  const noDiscount = { closing_discount_percent: null, next_price_minor: null, next_price_at: null };
  const plain = { is_surprise: false, estimated_value_minor: null, surprise_hint: null, is_bundle: false, bundle_items: [], ...noDiscount };
  const nextStepAt = kyivIso(new Date(from.getTime() + 60 * MINUTE));
  const L = LOT_IDS;
  return [
    {
      id: L.croissant, venue: VENUES.cafe, name: 'Круасан з мигдалем', description: 'Свіжа випічка сьогоднішнього дня.',
      category: 'Випічка', base_price_minor: 4500, currency: 'UAH', quantity: 5, ...pickup,
      // Next step of the venue's schedule: −30 % of the menu price in an hour.
      allergens: ['gluten', 'milk', 'eggs', 'nuts'], photo_url: photo(baseUrl, L.croissant, 'croissant_b.jpg'),
      ...plain, next_price_minor: 3150, next_price_at: nextStepAt, status: 'active', updated_at: at(50),
    },
    {
      id: L.bundle, venue: VENUES.cafe, name: 'Круасан + кава', description: null, category: null,
      base_price_minor: 8000, currency: 'UAH', quantity: 3, ...pickup, allergens: ['gluten', 'milk'],
      photo_url: photo(baseUrl, L.bundle, 'set.jpg'), ...plain, is_bundle: true,
      bundle_items: [{ name: 'Круасан з мигдалем', quantity: 1 }, { name: 'Кава фільтр', quantity: 1 }],
      status: 'active', updated_at: at(45),
    },
    {
      id: L.syrnyk, venue: VENUES.canteen, name: 'Сирник із родзинками', description: 'Дві штуки, зі сметаною.',
      category: 'Сніданки', base_price_minor: 6500, currency: 'UAH', quantity: 4, ...pickup,
      allergens: ['milk', 'eggs', 'gluten'], photo_url: photo(baseUrl, L.syrnyk, 'syrtea.jpg'),
      ...plain, status: 'active', updated_at: at(40),
    },
    {
      id: L.quiche, venue: VENUES.bakery, name: 'Кіш зі шпинатом', description: 'Шматок 200 г.',
      // Menu price 90,00 ₴; the −30 % step is already applied, −50 % comes next.
      category: 'Випічка', base_price_minor: 6300, currency: 'UAH', quantity: 2, ...pickup,
      allergens: ['gluten', 'milk', 'eggs'], photo_url: photo(baseUrl, L.quiche, 'quiche_a.jpg'),
      ...plain, closing_discount_percent: 30, next_price_minor: 4500, next_price_at: nextStepAt, status: 'active', updated_at: at(35),
    },
    {
      id: L.bread, venue: VENUES.bakery, name: 'Багет житній', description: null,
      category: 'Хліб', base_price_minor: 3800, currency: 'UAH', quantity: 6, ...pickup,
      allergens: ['gluten'], photo_url: photo(baseUrl, L.bread, 'bread.jpg'),
      ...plain, status: 'active', updated_at: at(30),
    },
    {
      id: L.surprise, venue: VENUES.bakery, name: 'Пакунок-сюрприз', description: 'Що лишилося з вітрини наприкінці дня.',
      category: null, base_price_minor: 9900, currency: 'UAH', quantity: 3, ...pickup,
      allergens: ['gluten', 'milk', 'eggs', 'nuts'], photo_url: photo(baseUrl, L.surprise, 'venue_bakery.jpg'),
      ...plain, is_surprise: true, estimated_value_minor: 25000, surprise_hint: 'Випічка',
      status: 'active', updated_at: at(25),
    },
    {
      id: L.lemonadeSoldOut, venue: VENUES.cafe, name: 'Лимонад домашній', description: '0,4 л.',
      category: 'Напої', base_price_minor: 3500, currency: 'UAH', quantity: 0, ...pickup,
      allergens: [], photo_url: photo(baseUrl, L.lemonadeSoldOut, 'lemonade.jpg'),
      ...plain, status: 'sold_out', updated_at: at(20),
    },
    {
      id: L.coffeeWithdrawn, venue: VENUES.cafe, name: 'Кава фільтр', description: null,
      category: 'Напої', base_price_minor: 3000, currency: 'UAH', quantity: 4, ...pickup,
      allergens: [], photo_url: photo(baseUrl, L.coffeeWithdrawn, 'coffee.jpg'),
      ...plain, status: 'withdrawn', updated_at: at(15),
    },
    {
      id: L.lunchClosed, venue: VENUES.canteen, name: 'Сет «Сирник + чай»', description: 'Обідній сет, видача вже закінчилася.',
      category: 'Обіди', base_price_minor: 9500, currency: 'UAH', quantity: 2,
      pickup_from: at(240), pickup_to: at(120), allergens: ['milk', 'eggs', 'gluten'],
      photo_url: photo(baseUrl, L.lunchClosed, 'syrnyk.jpg'), ...plain, status: 'active', updated_at: at(10),
    },
  ];
}

// ---------- helpers ----------

function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), ...headers });
  res.end(text);
}

function error(code, message, details) {
  return details === undefined ? { code, message } : { code, message, details };
}

function validationError(res, fields) {
  sendJson(res, 400, error('VALIDATION_ERROR', 'Request validation failed.', { fields }));
}

function isDateTime(value) {
  return typeof value === 'string' && DATE_TIME.test(value) && !Number.isNaN(Date.parse(value));
}

function confirmationCode() {
  const pick = () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return `${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

function encodeCursor(offset, since) {
  return Buffer.from(JSON.stringify({ o: offset, s: since ?? null })).toString('base64url');
}

function decodeCursor(cursor) {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Number.isInteger(value.o) && value.o >= 0 && (value.s === null || isDateTime(value.s))) return value;
  } catch { /* falls through */ }
  return undefined;
}

// ---------- server ----------

/**
 * Creates the mock. Options: apiKey (default mock-b2c-key), now (function returning the current Date, for tests).
 * Returns a Node http.Server; call .listen(port).
 */
export function createMockServer(options = {}) {
  const apiKey = options.apiKey ?? DEFAULT_API_KEY;
  const now = options.now ?? (() => new Date());
  let baseUrl = options.baseUrl ?? 'http://localhost:4010';
  let lots = [];
  let orders = new Map();
  let rate = new Map();

  function reset() {
    lots = buildLots(now(), baseUrl);
    orders = new Map();
    rate = new Map();
  }
  reset();

  function lotById(id) {
    return lots.find((lot) => lot.id === id);
  }

  // ----- handlers of the contract's operations -----

  function getHealth(req, res, scenario) {
    if (scenario === '503') {
      sendJson(res, 503, { status: 'degraded', version: VERSION, time: kyivIso(now()) });
      return;
    }
    sendJson(res, 200, { status: 'ok', version: VERSION, time: kyivIso(now()) });
  }

  function getFeed(req, res, url) {
    const params = url.searchParams;
    const fields = [];
    let since = params.get('updated_since');
    if (since !== null && !isDateTime(since)) fields.push({ field: 'updated_since', issue: 'must be an ISO 8601 date-time with a time zone' });
    let limit = 100;
    if (params.has('limit')) {
      const raw = params.get('limit');
      limit = /^\d+$/.test(raw) ? Number(raw) : NaN;
      if (!(limit >= 1 && limit <= 200)) fields.push({ field: 'limit', issue: 'must be an integer from 1 to 200' });
    }
    let offset = 0;
    if (params.has('cursor')) {
      const cursor = decodeCursor(params.get('cursor'));
      if (!cursor) fields.push({ field: 'cursor', issue: 'is not a cursor returned by this API' });
      else { offset = cursor.o; since = cursor.s; }
    }
    if (fields.length > 0) { validationError(res, fields); return; }

    // Without updated_since: all active lots. With it: every lot changed after it, including sold_out and withdrawn.
    const sinceMs = since === null ? null : Date.parse(since);
    const matching = lots
      .filter((lot) => (sinceMs === null ? lot.status === 'active' : Date.parse(lot.updated_at) > sinceMs))
      .sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at) || a.id.localeCompare(b.id));
    const items = matching.slice(offset, offset + limit);
    const next = offset + limit < matching.length ? encodeCursor(offset + limit, since) : null;
    sendJson(res, 200, { items, next_cursor: next, server_time: kyivIso(now()) });
  }

  function getLot(req, res, lotId) {
    if (!UUID.test(lotId)) { validationError(res, [{ field: 'lotId', issue: 'must be a UUID' }]); return; }
    const lot = lotById(lotId);
    if (!lot) { sendJson(res, 404, error('LOT_NOT_FOUND', 'Lot not found.', { lot_id: lotId })); return; }
    sendJson(res, 200, lot);
  }

  function validateOrderRequest(body) {
    const fields = [];
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return [{ field: '(body)', issue: 'must be a JSON object' }];
    if (typeof body.order_id !== 'string' || !UUID.test(body.order_id)) fields.push({ field: 'order_id', issue: 'must be a UUID' });
    if (typeof body.lot_id !== 'string' || !UUID.test(body.lot_id)) fields.push({ field: 'lot_id', issue: 'must be a UUID' });
    if (!Number.isInteger(body.quantity) || body.quantity < 1) fields.push({ field: 'quantity', issue: 'must be an integer >= 1' });
    if (!Number.isInteger(body.unit_price_minor) || body.unit_price_minor < 0) fields.push({ field: 'unit_price_minor', issue: 'must be an integer >= 0' });
    if (typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)) fields.push({ field: 'currency', issue: 'must be a 3-letter ISO 4217 code' });
    if (!isDateTime(body.purchased_at)) fields.push({ field: 'purchased_at', issue: 'must be an ISO 8601 date-time with a time zone' });
    return fields;
  }

  async function postOrder(req, res) {
    let body;
    try {
      const text = await readBody(req);
      body = JSON.parse(text);
    } catch {
      validationError(res, [{ field: '(body)', issue: 'must be valid JSON' }]);
      return;
    }
    const fields = validateOrderRequest(body);
    if (fields.length > 0) { validationError(res, fields); return; }

    const lot = lotById(body.lot_id);
    if (!lot) { sendJson(res, 404, error('LOT_NOT_FOUND', 'Lot not found.', { lot_id: body.lot_id })); return; }

    const existing = orders.get(body.order_id);
    if (existing) {
      const same = ['lot_id', 'quantity', 'unit_price_minor', 'currency'].every((k) => existing.request[k] === body[k])
        && Date.parse(existing.request.purchased_at) === Date.parse(body.purchased_at);
      if (same) sendJson(res, 200, existing.confirmation);
      else sendJson(res, 409, error('ORDER_ID_CONFLICT', 'Order already exists with different data.', { order_id: body.order_id }));
      return;
    }
    if (body.currency !== lot.currency) {
      sendJson(res, 422, error('CURRENCY_MISMATCH', 'Currency must match lot currency.', { expected: lot.currency, received: body.currency }));
      return;
    }
    if (lot.status !== 'active') {
      sendJson(res, 409, error('LOT_NOT_AVAILABLE', 'Lot is not active.', { lot_id: lot.id, status: lot.status }));
      return;
    }
    if (Date.parse(lot.pickup_to) <= now().getTime()) {
      sendJson(res, 422, error('PICKUP_WINDOW_CLOSED', 'Pickup window for this lot has ended.', { pickup_to: lot.pickup_to }));
      return;
    }
    if (body.quantity > lot.quantity) {
      sendJson(res, 409, error('INSUFFICIENT_QUANTITY', 'Requested quantity exceeds available quantity.', { lot_id: lot.id, requested: body.quantity, available: lot.quantity }));
      return;
    }

    lot.quantity -= body.quantity;
    if (lot.quantity === 0) lot.status = 'sold_out';
    lot.updated_at = kyivIso(now());
    const confirmation = {
      order_id: body.order_id,
      lot_id: lot.id,
      quantity: body.quantity,
      status: 'confirmed',
      confirmation_code: confirmationCode(),
      remaining_quantity: lot.quantity,
      qr_path: `/v1/orders/${body.order_id}/qr`,
    };
    orders.set(body.order_id, { request: body, confirmation, lot, pickupStatus: 'awaiting_pickup' });
    sendJson(res, 201, confirmation);
  }

  function getQr(req, res, orderId) {
    if (!UUID.test(orderId)) { validationError(res, [{ field: 'orderId', issue: 'must be a UUID' }]); return; }
    const order = orders.get(orderId);
    if (!order) { sendJson(res, 404, error('ORDER_NOT_FOUND', 'Order not found.', { order_id: orderId })); return; }
    sendJson(res, 200, {
      order_id: orderId,
      confirmation_code: order.confirmation.confirmation_code,
      status: order.pickupStatus,
      qr_image: { mime_type: 'image/png', data_base64: QR_PNG_BASE64 },
      // The mock venue issues no fiscal receipts (contract: null when the venue has them off).
      fiscal_receipt: null,
      pickup_from: order.lot.pickup_from,
      pickup_to: order.lot.pickup_to,
      venue: order.lot.venue,
    });
  }

  function getMedia(req, res, file) {
    // Lot photos, without a key (as the contract says for /v1/media/lots/{lotId}/{fileId}.jpg).
    const path = join(PHOTOS_DIR, file);
    if (!/^[a-z0-9_]+\.jpg$/.test(file) || !existsSync(path)) { sendJson(res, 404, { code: 'NOT_FOUND', message: 'Not found.' }); return; }
    const data = readFileSync(path);
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end(data);
  }

  // ----- mock-only helpers (not part of the contract) -----

  function mockPickup(req, res, orderId) {
    const order = orders.get(orderId);
    if (!order) { sendJson(res, 404, error('ORDER_NOT_FOUND', 'Order not found.', { order_id: orderId })); return; }
    order.pickupStatus = 'picked_up';
    sendJson(res, 200, { order_id: orderId, status: 'picked_up' });
  }

  // ----- auth, rate limit and simulated failures -----

  function checkKey(req, res) {
    if (req.headers['x-api-key'] !== apiKey) {
      sendJson(res, 401, error('UNAUTHORIZED', 'Missing or invalid API key.'));
      return false;
    }
    const minute = Math.floor(now().getTime() / MINUTE);
    const entry = rate.get(apiKey);
    const count = entry && entry.minute === minute ? entry.count + 1 : 1;
    rate.set(apiKey, { minute, count });
    if (count > RATE_LIMIT_PER_MINUTE) {
      const retry = Math.max(1, 60 - Math.floor((now().getTime() % MINUTE) / 1000));
      sendJson(res, 429, error('RATE_LIMITED', 'Rate limit exceeded.', { retry_after_seconds: retry }), { 'Retry-After': String(retry) });
      return false;
    }
    return true;
  }

  /** X-Mock-Error: 429 | 500 | 503 forces that failure on any contract call (503 only for /v1/health). */
  function forcedFailure(res, scenario, path) {
    if (scenario === '429') {
      sendJson(res, 429, error('RATE_LIMITED', 'Rate limit exceeded.', { retry_after_seconds: 23 }), { 'Retry-After': '23' });
      return true;
    }
    if (scenario === '500' && path !== '/v1/health') {
      sendJson(res, 500, error('INTERNAL_ERROR', 'Unexpected server error.'));
      return true;
    }
    return false;
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://mock.local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';
    const scenario = String(req.headers['x-mock-error'] ?? '');

    // CORS, so a browser (Expo web) can call the mock directly.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, X-Mock-Error');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const route = (pattern) => path.match(pattern);
    let m;

    if (path === '/__mock/reset' && method === 'POST') { reset(); sendJson(res, 200, { reset: true }); return; }
    if ((m = route(/^\/__mock\/orders\/([^/]+)\/pickup$/)) && method === 'POST') { mockPickup(req, res, m[1]); return; }
    if ((m = route(/^\/v1\/media\/lots\/[^/]+\/([^/]+)$/)) && method === 'GET') { getMedia(req, res, m[1]); return; }

    const operations = [
      { pattern: /^\/v1\/health$/, method: 'GET', auth: false, run: () => getHealth(req, res, scenario) },
      { pattern: /^\/v1\/lots\/feed$/, method: 'GET', auth: true, run: () => getFeed(req, res, url) },
      { pattern: /^\/v1\/lots\/([^/]+)$/, method: 'GET', auth: true, run: (id) => getLot(req, res, id) },
      { pattern: /^\/v1\/orders$/, method: 'POST', auth: true, run: () => postOrder(req, res) },
      { pattern: /^\/v1\/orders\/([^/]+)\/qr$/, method: 'GET', auth: true, run: (id) => getQr(req, res, id) },
    ];
    const matches = operations.filter((op) => op.pattern.test(path));
    if (matches.length === 0) { sendJson(res, 404, { code: 'NOT_FOUND', message: `No such path in the contract: ${path}` }); return; }
    const op = matches.find((o) => o.method === method);
    if (!op) { sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED', message: `Use ${matches.map((o) => o.method).join(', ')}.` }); return; }

    if (op.auth && !checkKey(req, res)) return;
    if (forcedFailure(res, scenario, path)) return;
    const [, param] = path.match(op.pattern) ?? [];
    await op.run(param ? decodeURIComponent(param) : undefined);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, error('INTERNAL_ERROR', 'Unexpected server error.'));
      else res.end();
    });
  });
  server.on('listening', () => {
    const address = server.address();
    if (!options.baseUrl && address && typeof address === 'object') {
      baseUrl = `http://localhost:${address.port}`;
      reset();
    }
  });
  return server;
}

// Started directly: node contracts/mock/server.mjs
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 4010);
  const apiKey = process.env.MOCK_API_KEY ?? DEFAULT_API_KEY;
  const host = process.env.HOST ?? '0.0.0.0';
  const baseUrl = process.env.PUBLIC_URL ?? `http://localhost:${port}`;
  createMockServer({ apiKey, baseUrl }).listen(port, host, () => {
    console.log(`B2B mock слухає на ${baseUrl}`);
    console.log(`API-ключ (заголовок X-API-Key): ${apiKey}`);
    console.log(`Перевірка: curl ${baseUrl}/v1/health`);
  });
}
