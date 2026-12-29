import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { deriveOrderSecrets, hashQrToken, offlineCheck } from '../src/orders/order-secrets';
import { createTestApp, TestApp } from './support/test-app';

interface VenueOrderBody {
  order_id: string;
  lot_name: string;
  photo_url: string | null;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  currency: string;
  pickup_from: string;
  pickup_to: string;
  purchased_at: string;
  status: 'awaiting_pickup' | 'picked_up';
  redeemed_at: string | null;
  today: boolean;
  expired: boolean;
}

interface ListBody {
  orders: VenueOrderBody[];
}

interface ErrorBody {
  code: string;
}

const HOUR = 60 * 60 * 1000;

function inHours(hours: number): string {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

describe('Venue orders (staff): GET /v1/venue/orders', () => {
  let t: TestApp;
  let venueId: string;
  let cashierToken: string;
  let adminToken: string;
  let otherVenueToken: string;
  let apiKey: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    adminToken = (await t.login('admin.iryna')).access_token;
    const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Ранок»' });
    await t.createStaff({ venueId: otherVenue, login: 'cashier.petro', role: 'cashier' });
    otherVenueToken = (await t.login('cashier.petro')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  const bearer = (token = cashierToken): [string, string] => ['Authorization', `Bearer ${token}`];

  async function placeOrder(token = cashierToken, name = 'Круасан з маслом'): Promise<{ orderId: string; code: string; token: string }> {
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer(token))
      .send({ name, base_price_minor: 4500, quantity: 5, pickup_from: inHours(-1), pickup_to: inHours(2) })
      .expect(201);
    const lotId = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${lotId}/publish`).set(...bearer(token)).expect(200);
    const orderId = randomUUID();
    const response = await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lotId, quantity: 2, unit_price_minor: 2700, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);
    const secrets = deriveOrderSecrets(process.env.QR_TOKEN_SECRET ?? '', orderId);
    return { orderId, code: (response.body as { confirmation_code: string }).confirmation_code, token: secrets.token };
  }

  /** Moves the order's pickup window, in SQL (the API refuses windows in the past). */
  async function setWindow(orderId: string, fromSql: string, toSql: string): Promise<void> {
    await t.pool.query(
      `UPDATE lots SET pickup_from = ${fromSql}, pickup_to = ${toSql} WHERE id = (SELECT lot_id FROM orders WHERE order_id = $1)`,
      [orderId],
    );
  }

  async function list(token = cashierToken): Promise<VenueOrderBody[]> {
    const response = await t.http().get('/v1/venue/orders').set(...bearer(token)).expect(200);
    return (response.body as ListBody).orders;
  }

  it('lists the venue\'s confirmed order with today: true and the totals, for a cashier and an admin', async () => {
    const { orderId } = await placeOrder();
    const [order] = await list();
    expect(order).toMatchObject({
      order_id: orderId,
      lot_name: 'Круасан з маслом',
      photo_url: null,
      quantity: 2,
      unit_price_minor: 2700,
      total_minor: 5400,
      currency: 'UAH',
      status: 'awaiting_pickup',
      redeemed_at: null,
      today: true,
      expired: false,
    });
    expect((await list(adminToken)).map((o) => o.order_id)).toEqual([orderId]);
  });

  it('never returns the confirmation code or the QR token, by key or by value', async () => {
    const { code, token } = await placeOrder();
    const response = await t.http().get('/v1/venue/orders').set(...bearer()).expect(200);
    const raw = JSON.stringify(response.body);
    expect(raw).not.toContain('confirmation_code');
    expect(raw).not.toContain('token');
    expect(raw).not.toContain(code);
    expect(raw).not.toContain(token);
  });

  it('leaves out another venue\'s orders and redeemed orders', async () => {
    await placeOrder(otherVenueToken, 'Чужий лот');
    const { code } = await placeOrder();
    await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ confirmation_code: code }).expect(200);
    expect(await list()).toEqual([]);
  });

  it('keeps today\'s expired order last with expired: true, leaves out yesterday\'s, and returns tomorrow\'s with today: false', async () => {
    const expiredToday = await placeOrder(cashierToken, 'Прострочений');
    const current = await placeOrder(cashierToken, 'Поточний');
    const yesterday = await placeOrder(cashierToken, 'Учорашній');
    const tomorrow = await placeOrder(cashierToken, 'Завтрашній');
    // "Today" follows the venue's timezone; the expired window ends a minute ago but after the local midnight.
    await setWindow(
      expiredToday.orderId,
      `greatest(now() - interval '2 minutes', date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv')`,
      `greatest(now() - interval '1 minute', date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' + interval '1 second')`,
    );
    await setWindow(
      yesterday.orderId,
      `date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' - interval '3 hours'`,
      `date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' - interval '1 hour'`,
    );
    await setWindow(
      tomorrow.orderId,
      `date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' + interval '1 day 2 hours'`,
      `date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' + interval '1 day 4 hours'`,
    );

    const orders = await list();
    const ids = orders.map((o) => o.order_id);
    expect(ids).not.toContain(yesterday.orderId);
    expect(orders.find((o) => o.order_id === tomorrow.orderId)).toMatchObject({ today: false, expired: false });
    expect(orders.find((o) => o.order_id === current.orderId)).toMatchObject({ today: true, expired: false });
    expect(orders.find((o) => o.order_id === expiredToday.orderId)).toMatchObject({ today: true, expired: true });
    expect(ids[ids.length - 1]).toBe(expiredToday.orderId);
    expect(ids.indexOf(current.orderId)).toBeLessThan(ids.indexOf(tomorrow.orderId));
  });

  it('carries offline check fingerprints only for today\'s orders awaiting pickup (PRD 8, TC-1.2, TC-1.3)', async () => {
    const current = await placeOrder(cashierToken, 'Поточний');
    const tomorrow = await placeOrder(cashierToken, 'Завтрашній');
    await setWindow(
      tomorrow.orderId,
      `date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' + interval '1 day 2 hours'`,
      `date_trunc('day', now() AT TIME ZONE 'Europe/Kyiv') AT TIME ZONE 'Europe/Kyiv' + interval '1 day 4 hours'`,
    );

    const orders = (await list()) as (VenueOrderBody & { offline_check: { code: string; qr: string } | null })[];

    expect(orders.find((o) => o.order_id === tomorrow.orderId)?.offline_check).toBeNull();
    const check = orders.find((o) => o.order_id === current.orderId)?.offline_check;
    expect(check).toEqual({
      code: offlineCheck(current.orderId, current.code, hashQrToken(current.token)).code,
      qr: offlineCheck(current.orderId, current.code, hashQrToken(current.token)).qr,
    });
    expect(check?.code).toMatch(/^[0-9a-f]{5}$/);
  });

  it('rejects a request without a staff token, and a B2C API key in place of one', async () => {
    await t.http().get('/v1/venue/orders').expect(401);
    const response = await t.http().get('/v1/venue/orders').set('X-API-Key', apiKey).expect(401);
    expect((response.body as ErrorBody).code).toBe('UNAUTHORIZED');
  });
});

describe('Venue orders (staff): GET /v1/venue/orders/:orderId', () => {
  let t: TestApp;
  let cashierToken: string;
  let otherVenueToken: string;
  let apiKey: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    const venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Ранок»' });
    await t.createStaff({ venueId: otherVenue, login: 'cashier.petro', role: 'cashier' });
    otherVenueToken = (await t.login('cashier.petro')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  const bearer = (token = cashierToken): [string, string] => ['Authorization', `Bearer ${token}`];

  async function placeOrder(): Promise<{ orderId: string; code: string; token: string }> {
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send({ name: 'Круасан з маслом', base_price_minor: 4500, quantity: 5, pickup_from: inHours(-1), pickup_to: inHours(2) })
      .expect(201);
    const lotId = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${lotId}/publish`).set(...bearer()).expect(200);
    const orderId = randomUUID();
    const response = await t
      .http()
      .post('/v1/orders')
      .set('X-API-Key', apiKey)
      .send({ order_id: orderId, lot_id: lotId, quantity: 2, unit_price_minor: 2700, currency: 'UAH', purchased_at: new Date().toISOString() })
      .expect(201);
    const secrets = deriveOrderSecrets(process.env.QR_TOKEN_SECRET ?? '', orderId);
    return { orderId, code: (response.body as { confirmation_code: string }).confirmation_code, token: secrets.token };
  }

  it('returns one order without the code, and after redemption with status picked_up', async () => {
    const { orderId, code, token } = await placeOrder();
    const before = await t.http().get(`/v1/venue/orders/${orderId}`).set(...bearer()).expect(200);
    expect(before.body).toMatchObject({ order_id: orderId, status: 'awaiting_pickup', total_minor: 5400, redeemed_at: null });
    const raw = JSON.stringify(before.body);
    expect(raw).not.toContain(code);
    expect(raw).not.toContain(token);
    expect(raw).not.toContain('confirmation_code');

    await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ confirmation_code: code }).expect(200);
    const after = await t.http().get(`/v1/venue/orders/${orderId}`).set(...bearer()).expect(200);
    expect(after.body).toMatchObject({ order_id: orderId, status: 'picked_up' });
    expect((after.body as VenueOrderBody).redeemed_at).not.toBeNull();
  });

  it('answers 404 alike for another venue\'s order and a missing one', async () => {
    const { orderId } = await placeOrder();
    const foreign = await t.http().get(`/v1/venue/orders/${orderId}`).set(...bearer(otherVenueToken)).expect(404);
    const missing = await t.http().get(`/v1/venue/orders/${randomUUID()}`).set(...bearer()).expect(404);
    expect((foreign.body as ErrorBody).code).toBe('ORDER_NOT_FOUND');
    expect((missing.body as ErrorBody).code).toBe('ORDER_NOT_FOUND');
  });

  it('rejects an id that is not a uuid with 400', async () => {
    await t.http().get('/v1/venue/orders/not-a-uuid').set(...bearer()).expect(400);
  });
});
