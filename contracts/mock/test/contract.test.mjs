// Checks that the mock answers exactly as contracts/b2c-contract.yaml describes:
// every response's status must be described for its operation and its body must match the schema,
// and every status the contract describes must be reproducible on the mock.
// Run from the repository root (needs `npm ci` in src/backend once, for ajv and js-yaml):
//   node --test contracts/mock/test/contract.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMockServer, DEFAULT_API_KEY, LOT_IDS } from '../server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
// Same libraries (and versions) the backend's own contract check uses; no new dependency.
const backendRequire = createRequire(join(ROOT, 'src', 'backend', 'package.json'));
const Ajv2020 = backendRequire('ajv/dist/2020').default;
const { load } = backendRequire('js-yaml');

const spec = load(readFileSync(join(ROOT, 'contracts', 'b2c-contract.yaml'), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addFormat('uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
ajv.addFormat('date-time', (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)));
ajv.addFormat('uri', (v) => URL.canParse(v));
ajv.addSchema(spec, 'b2c');

const KEY_HEADER = spec.components.securitySchemes.ApiKeyAuth.name;
const routes = Object.keys(spec.paths)
  .map((template) => ({ template, pattern: new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`) }))
  .sort((a, b) => Number(a.template.includes('{')) - Number(b.template.includes('{')));

/** Statuses hit per operation, e.g. "POST /v1/orders" -> Set{201, 409}. */
const seen = new Map();

function esc(segment) {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function deref(pointer) {
  let current = pointer;
  for (;;) {
    const node = current.slice(2).split('/').reduce((n, s) => n[s.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
    if (typeof node.$ref !== 'string') return { pointer: current, node };
    current = node.$ref;
  }
}

/** Fails the test if the response is not described by the contract. */
function assertMatchesContract(method, path, response, body) {
  const route = routes.find((r) => r.pattern.test(path));
  assert.ok(route, `${method} ${path}: path is not in the contract`);
  const operation = spec.paths[route.template][method.toLowerCase()];
  assert.ok(operation, `${method} ${route.template}: method is not in the contract`);
  const status = String(response.status);
  assert.ok(status in operation.responses, `${method} ${route.template}: status ${status} is not described (described: ${Object.keys(operation.responses).join(', ')})`);
  const key = `${method} ${route.template}`;
  if (!seen.has(key)) seen.set(key, new Set());
  seen.get(key).add(status);

  const { pointer, node } = deref(`#/paths/${esc(route.template)}/${method.toLowerCase()}/responses/${status}`);
  for (const [name, header] of Object.entries(node.headers ?? {})) {
    const value = response.headers.get(name);
    assert.ok(value !== null, `${key} ${status}: header ${name} is missing`);
    if (header.schema?.type === 'integer') assert.match(value, /^\d+$/, `${key} ${status}: header ${name} must be an integer`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  const mediaType = Object.keys(node.content ?? {}).find((t) => contentType.startsWith(t));
  assert.ok(mediaType, `${key} ${status}: content type "${contentType}" is not described`);
  const validate = ajv.getSchema(`b2c${pointer}/content/${esc(mediaType)}/schema`) ?? ajv.compile({ $ref: `b2c${pointer}/content/${esc(mediaType)}/schema` });
  const ok = validate(body);
  assert.ok(ok, `${key} ${status}: body does not match the schema: ${JSON.stringify(validate.errors)}`);
}

let server;
let base;

async function call(method, path, { key = DEFAULT_API_KEY, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (key !== null) init.headers[KEY_HEADER] = key;
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const response = await fetch(`${base}${path}`, init);
  const json = await response.json();
  assertMatchesContract(method, path.split('?')[0], response, json);
  return { status: response.status, body: json, headers: response.headers };
}

function order(overrides = {}) {
  return {
    order_id: crypto.randomUUID(),
    lot_id: LOT_IDS.croissant,
    quantity: 1,
    unit_price_minor: 2700,
    currency: 'UAH',
    purchased_at: new Date().toISOString(),
    ...overrides,
  };
}

before(async () => {
  server = createMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('GET /v1/health', () => {
  test('200 without a key', async () => {
    const r = await call('GET', '/v1/health', { key: null });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
  });
  test('503 and 429 on request', async () => {
    assert.equal((await call('GET', '/v1/health', { key: null, headers: { 'X-Mock-Error': '503' } })).status, 503);
    assert.equal((await call('GET', '/v1/health', { key: null, headers: { 'X-Mock-Error': '429' } })).status, 429);
  });
});

describe('GET /v1/lots/feed', () => {
  test('200: first request returns only active lots, including the surprise', async () => {
    const r = await call('GET', '/v1/lots/feed');
    assert.equal(r.status, 200);
    assert.ok(r.body.items.length >= 5);
    assert.ok(r.body.items.every((lot) => lot.status === 'active'));
    assert.equal(r.body.next_cursor, null);
    const surprise = r.body.items.find((lot) => lot.is_surprise);
    assert.ok(surprise, 'no surprise lot');
    assert.equal(surprise.is_bundle, false);
    assert.equal(surprise.category, null);
    assert.ok(surprise.estimated_value_minor > surprise.base_price_minor);
    assert.equal(typeof surprise.surprise_hint, 'string');
    assert.ok(r.body.items.some((lot) => lot.is_bundle && lot.bundle_items.length > 0), 'no bundle');
  });
  test('200: «Знижка до закриття» fields are present, an applied step and a next step are shown', async () => {
    const { items } = (await call('GET', '/v1/lots/feed')).body;
    for (const lot of items) {
      for (const field of ['closing_discount_percent', 'next_price_minor', 'next_price_at']) assert.ok(field in lot, `${lot.name}: no ${field}`);
      if (lot.next_price_minor !== null) {
        assert.ok(lot.next_price_minor < lot.base_price_minor, `${lot.name}: next price is not lower`);
        const at = Date.parse(lot.next_price_at);
        assert.ok(at > Date.parse(lot.pickup_from) && at < Date.parse(lot.pickup_to), `${lot.name}: next step is outside pickup`);
      } else {
        assert.equal(lot.next_price_at, null);
      }
    }
    assert.ok(items.some((lot) => lot.closing_discount_percent !== null), 'no lot with an applied step');
    assert.ok(items.some((lot) => lot.closing_discount_percent === null && lot.next_price_minor !== null), 'no lot with only a next step');
  });
  test('200: updated_since also returns sold_out and withdrawn lots', async () => {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const r = await call('GET', `/v1/lots/feed?updated_since=${encodeURIComponent(since)}`);
    const statuses = new Set(r.body.items.map((lot) => lot.status));
    assert.ok(statuses.has('sold_out') && statuses.has('withdrawn'));
  });
  test('200: pages with limit and cursor cover the whole feed without repeats', async () => {
    const all = (await call('GET', '/v1/lots/feed')).body.items.map((l) => l.id);
    const ids = [];
    let cursor = null;
    do {
      const r = await call('GET', `/v1/lots/feed?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      assert.ok(r.body.items.length <= 2);
      ids.push(...r.body.items.map((l) => l.id));
      cursor = r.body.next_cursor;
    } while (cursor);
    assert.deepEqual(ids, all);
  });
  test('400 on a bad date, limit or cursor', async () => {
    for (const q of ['updated_since=вчора', 'limit=0', 'limit=201', 'cursor=@@@']) {
      const r = await call('GET', `/v1/lots/feed?${q}`);
      assert.equal(r.status, 400, q);
      assert.equal(r.body.code, 'VALIDATION_ERROR');
    }
  });
  test('401 without a key or with a wrong key', async () => {
    assert.equal((await call('GET', '/v1/lots/feed', { key: null })).body.code, 'UNAUTHORIZED');
    assert.equal((await call('GET', '/v1/lots/feed', { key: 'wrong' })).status, 401);
  });
  test('429 and 500 on request', async () => {
    const r = await call('GET', '/v1/lots/feed', { headers: { 'X-Mock-Error': '429' } });
    assert.equal(r.status, 429);
    assert.equal(r.headers.get('retry-after'), '23');
    assert.equal((await call('GET', '/v1/lots/feed', { headers: { 'X-Mock-Error': '500' } })).status, 500);
  });
});

describe('GET /v1/lots/{lotId}', () => {
  test('200 for an active, a surprise and a sold-out lot', async () => {
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.croissant}`)).body.status, 'active');
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.surprise}`)).body.is_surprise, true);
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.lemonadeSoldOut}`)).body.status, 'sold_out');
  });
  test('400, 401, 404, 429, 500', async () => {
    assert.equal((await call('GET', '/v1/lots/not-a-uuid')).status, 400);
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.croissant}`, { key: null })).status, 401);
    const missing = await call('GET', `/v1/lots/${crypto.randomUUID()}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'LOT_NOT_FOUND');
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.croissant}`, { headers: { 'X-Mock-Error': '429' } })).status, 429);
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.croissant}`, { headers: { 'X-Mock-Error': '500' } })).status, 500);
  });
});

describe('POST /v1/orders and GET /v1/orders/{orderId}/qr', () => {
  test('201, then 200 on repeat, then 409 ORDER_ID_CONFLICT; QR before and after pickup', async () => {
    const before = (await call('GET', `/v1/lots/${LOT_IDS.bread}`)).body.quantity;
    const body = order({ lot_id: LOT_IDS.bread, quantity: 2 });
    const first = await call('POST', '/v1/orders', { body });
    assert.equal(first.status, 201);
    assert.equal(first.body.remaining_quantity, before - 2);
    assert.equal(first.body.qr_path, `/v1/orders/${body.order_id}/qr`);
    const repeat = await call('POST', '/v1/orders', { body });
    assert.equal(repeat.status, 200);
    assert.deepEqual(repeat.body, first.body);
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.bread}`)).body.quantity, before - 2);
    const conflict = await call('POST', '/v1/orders', { body: { ...body, quantity: 1 } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'ORDER_ID_CONFLICT');

    const qr = await call('GET', first.body.qr_path);
    assert.equal(qr.status, 200);
    assert.equal(qr.body.confirmation_code, first.body.confirmation_code);
    assert.equal(qr.body.status, 'awaiting_pickup');
    assert.ok(Buffer.from(qr.body.qr_image.data_base64, 'base64').subarray(1, 4).toString() === 'PNG');
    const pickup = await fetch(`${base}/__mock/orders/${body.order_id}/pickup`, { method: 'POST' });
    assert.equal(pickup.status, 200);
    assert.equal((await call('GET', first.body.qr_path)).body.status, 'picked_up');
  });
  test('buying the rest makes the lot sold_out, visible in the feed', async () => {
    const lot = (await call('GET', `/v1/lots/${LOT_IDS.quiche}`)).body;
    const since = new Date(Date.now() - 1000).toISOString();
    const r = await call('POST', '/v1/orders', { body: order({ lot_id: LOT_IDS.quiche, quantity: lot.quantity }) });
    assert.equal(r.body.remaining_quantity, 0);
    assert.equal((await call('GET', `/v1/lots/${LOT_IDS.quiche}`)).body.status, 'sold_out');
    const feed = await call('GET', `/v1/lots/feed?updated_since=${encodeURIComponent(since)}`);
    assert.equal(feed.body.items.find((l) => l.id === LOT_IDS.quiche)?.status, 'sold_out');
  });
  test('the surprise lot can be bought', async () => {
    const r = await call('POST', '/v1/orders', { body: order({ lot_id: LOT_IDS.surprise, unit_price_minor: 9900 }) });
    assert.equal(r.status, 201);
  });
  test('409 INSUFFICIENT_QUANTITY and LOT_NOT_AVAILABLE', async () => {
    const tooMany = await call('POST', '/v1/orders', { body: order({ quantity: 99 }) });
    assert.equal(tooMany.status, 409);
    assert.equal(tooMany.body.code, 'INSUFFICIENT_QUANTITY');
    for (const id of [LOT_IDS.lemonadeSoldOut, LOT_IDS.coffeeWithdrawn]) {
      const r = await call('POST', '/v1/orders', { body: order({ lot_id: id }) });
      assert.equal(r.status, 409);
      assert.equal(r.body.code, 'LOT_NOT_AVAILABLE');
    }
  });
  test('422 CURRENCY_MISMATCH and PICKUP_WINDOW_CLOSED', async () => {
    const currency = await call('POST', '/v1/orders', { body: order({ currency: 'EUR' }) });
    assert.equal(currency.status, 422);
    assert.equal(currency.body.code, 'CURRENCY_MISMATCH');
    const closed = await call('POST', '/v1/orders', { body: order({ lot_id: LOT_IDS.lunchClosed }) });
    assert.equal(closed.status, 422);
    assert.equal(closed.body.code, 'PICKUP_WINDOW_CLOSED');
  });
  test('400, 401, 404, 429, 500', async () => {
    assert.equal((await call('POST', '/v1/orders', { body: order({ quantity: 0 }) })).status, 400);
    assert.equal((await call('POST', '/v1/orders', { body: '{not json' })).status, 400);
    assert.equal((await call('POST', '/v1/orders', { body: order(), key: 'wrong' })).status, 401);
    assert.equal((await call('POST', '/v1/orders', { body: order({ lot_id: crypto.randomUUID() }) })).body.code, 'LOT_NOT_FOUND');
    assert.equal((await call('POST', '/v1/orders', { body: order(), headers: { 'X-Mock-Error': '429' } })).status, 429);
    assert.equal((await call('POST', '/v1/orders', { body: order(), headers: { 'X-Mock-Error': '500' } })).status, 500);
  });
  test('QR: 400, 401, 404 ORDER_NOT_FOUND, 429, 500', async () => {
    const id = crypto.randomUUID();
    assert.equal((await call('GET', '/v1/orders/not-a-uuid/qr')).status, 400);
    assert.equal((await call('GET', `/v1/orders/${id}/qr`, { key: null })).status, 401);
    assert.equal((await call('GET', `/v1/orders/${id}/qr`)).body.code, 'ORDER_NOT_FOUND');
    assert.equal((await call('GET', `/v1/orders/${id}/qr`, { headers: { 'X-Mock-Error': '429' } })).status, 429);
    assert.equal((await call('GET', `/v1/orders/${id}/qr`, { headers: { 'X-Mock-Error': '500' } })).status, 500);
  });
});

describe('rate limit', () => {
  test('the 101st request in a minute gets 429 with Retry-After', async () => {
    const limited = createMockServer({ now: () => new Date('2026-12-28T12:00:30Z') });
    await new Promise((resolve) => limited.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${limited.address().port}/v1/lots/${LOT_IDS.croissant}`;
    try {
      for (let i = 0; i < 100; i += 1) assert.equal((await fetch(url, { headers: { [KEY_HEADER]: DEFAULT_API_KEY } })).status, 200);
      const r = await fetch(url, { headers: { [KEY_HEADER]: DEFAULT_API_KEY } });
      assert.equal(r.status, 429);
      assert.equal(r.headers.get('retry-after'), '30');
    } finally {
      await new Promise((resolve) => limited.close(resolve));
    }
  });
});

describe('photos', () => {
  test('lot photo_url is served without a key', async () => {
    const lot = (await call('GET', `/v1/lots/${LOT_IDS.surprise}`)).body;
    const r = await fetch(lot.photo_url.replace(/^http:\/\/localhost:\d+/, base));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
  });
});

// Registered last, so it runs after every request above.
describe('coverage', () => {
  test('every status the contract describes is reproducible on the mock', () => {
    const missing = [];
    for (const [template, methods] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        const key = `${method.toUpperCase()} ${template}`;
        for (const status of Object.keys(operation.responses)) {
          if (!seen.get(key)?.has(status)) missing.push(`${key} ${status}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });
});
