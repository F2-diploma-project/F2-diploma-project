import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { deriveOrderSecrets } from '../src/orders/order-secrets';
import { createTestApp, TestApp } from './support/test-app';

interface ErrorBody {
  code: string;
  details?: Record<string, unknown>;
}

interface ConfirmationBody {
  order_id: string;
  lot_id: string;
  quantity: number;
  status: string;
  confirmation_code: string;
  remaining_quantity: number;
  qr_path: string;
}

interface QrBody {
  order_id: string;
  confirmation_code: string;
  status: string;
  qr_image: { mime_type: string; data_base64: string };
  pickup_from: string;
  pickup_to: string;
  venue: { id: string; name: string; address: string; location: { lat: number; lng: number } };
}

interface PreviewBody {
  order_id: string;
  confirmation_code: string;
  lot_name: string;
  photo_url: string | null;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  currency: string;
  pickup_from: string;
  pickup_to: string;
  status: string;
  redeemed_at: string | null;
}

interface RedemptionBody {
  order_id: string;
  confirmation_code: string;
  lot_name: string;
  quantity: number;
  redeemed_at: string;
  late: boolean;
}

const HOUR = 60 * 60 * 1000;
const CODE_PATTERN = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function inHours(hours: number): string {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

describe('Orders (B2C) and redemptions (staff)', () => {
  let t: TestApp;
  let venueId: string;
  let cashierId: string;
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
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    const otherVenue = await t.createVenue({ name: 'Кав\'ярня «Ранок»' });
    await t.createStaff({ venueId: otherVenue, login: 'cashier.petro', role: 'cashier' });
    otherVenueToken = (await t.login('cashier.petro')).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  const bearer = (token = cashierToken): [string, string] => ['Authorization', `Bearer ${token}`];
  const withKey = (): [string, string] => ['X-API-Key', apiKey];

  async function activeLot(overrides: Record<string, unknown> = {}): Promise<string> {
    const created = await t
      .http()
      .post('/v1/venue/lots')
      .set(...bearer())
      .send({
        name: 'Круасан з маслом',
        base_price_minor: 4500,
        quantity: 5,
        pickup_from: inHours(-1),
        pickup_to: inHours(2),
        ...overrides,
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    await t.http().post(`/v1/venue/lots/${id}/publish`).set(...bearer()).expect(200);
    return id;
  }

  function orderBody(lotId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      order_id: randomUUID(),
      lot_id: lotId,
      quantity: 2,
      unit_price_minor: 2700,
      currency: 'UAH',
      purchased_at: '2026-10-10T19:05:12+03:00',
      ...overrides,
    };
  }

  function confirm(body: Record<string, unknown>) {
    return t.http().post('/v1/orders').set(...withKey()).send(body);
  }

  async function lotQuantity(lotId: string): Promise<{ quantity: number; status: string }> {
    const result = await t.pool.query<{ quantity: number; status: string }>(
      'SELECT quantity, status FROM lots WHERE id = $1',
      [lotId],
    );
    const row = result.rows[0];
    if (!row) throw new Error('lot not found');
    return row;
  }

  /** A confirmed order and the token its QR code carries. */
  async function placeOrder(lotOverrides: Record<string, unknown> = {}): Promise<{ orderId: string; token: string; code: string }> {
    const lotId = await activeLot(lotOverrides);
    const body = orderBody(lotId);
    const response = await confirm(body).expect(201);
    const orderId = body.order_id as string;
    const secrets = deriveOrderSecrets(process.env.QR_TOKEN_SECRET ?? '', orderId);
    return { orderId, token: secrets.token, code: (response.body as ConfirmationBody).confirmation_code };
  }

  async function expire(orderId: string): Promise<void> {
    await t.pool.query(
      `UPDATE lots SET pickup_from = now() - interval '3 hours', pickup_to = now() - interval '1 minute'
       WHERE id = (SELECT lot_id FROM orders WHERE order_id = $1)`,
      [orderId],
    );
  }

  /** The admin changes "pick up until" of the order's lot through the API. */
  async function movePickupTo(orderId: string, pickupTo: string): Promise<void> {
    const found = await t.pool.query<{ lot_id: string; version: number }>(
      'SELECT l.id AS lot_id, l.version FROM orders o JOIN lots l ON l.id = o.lot_id WHERE o.order_id = $1',
      [orderId],
    );
    const lot = found.rows[0];
    if (!lot) throw new Error('order not found');
    await t
      .http()
      .patch(`/v1/venue/lots/${lot.lot_id}`)
      .set(...bearer())
      .send({ version: lot.version, pickup_to: pickupTo })
      .expect(200);
  }

  describe('POST /v1/orders', () => {
    it('rejects a request without X-API-Key', async () => {
      const response = await t.http().post('/v1/orders').send(orderBody(randomUUID())).expect(401);
      expect((response.body as ErrorBody).code).toBe('UNAUTHORIZED');
    });

    it('rejects a staff token: orders are for the B2C module only', async () => {
      await t.http().post('/v1/orders').set(...bearer()).send(orderBody(randomUUID())).expect(401);
    });

    it('confirms a purchase, reduces the lot quantity and returns the confirmation', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);

      const response = await confirm(body).expect(201);

      const confirmation = response.body as ConfirmationBody;
      expect(Object.keys(confirmation).sort()).toEqual([
        'confirmation_code',
        'lot_id',
        'order_id',
        'qr_path',
        'quantity',
        'remaining_quantity',
        'status',
      ]);
      expect(confirmation).toMatchObject({
        order_id: body.order_id,
        lot_id: lotId,
        quantity: 2,
        status: 'confirmed',
        remaining_quantity: 3,
        qr_path: `/v1/orders/${body.order_id as string}/qr`,
      });
      expect(confirmation.confirmation_code).toMatch(CODE_PATTERN);
      expect(await lotQuantity(lotId)).toEqual({ quantity: 3, status: 'active' });
    });

    it('stores only the hash of the QR token', async () => {
      const { orderId, token } = await placeOrder();
      const result = await t.pool.query<{ token_hash: Buffer }>('SELECT token_hash FROM qr_tokens WHERE order_id = $1', [orderId]);
      const stored = result.rows[0]?.token_hash;
      expect(stored).toHaveLength(32);
      expect(stored?.toString('utf8')).not.toContain(token);
    });

    it('answers a repeated order_id with 200 and the same result, without reducing the quantity twice', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      const first = await confirm(body).expect(201);

      const again = await confirm({ ...body, purchased_at: '2026-10-10T16:05:12Z' }).expect(200);

      expect(again.body).toEqual(first.body);
      expect((await lotQuantity(lotId)).quantity).toBe(3);
    });

    it('answers a repeat of the same order from another B2C key with 409 ORDER_ID_CONFLICT, without its code', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      await confirm(body).expect(201);
      const otherKey = (await createApiKey(t.pool, 'other-partner')).key;

      const response = await t.http().post('/v1/orders').set('X-API-Key', otherKey).send(body).expect(409);

      expect(response.body).toMatchObject({ code: 'ORDER_ID_CONFLICT', details: { order_id: body.order_id } });
      expect(JSON.stringify(response.body)).not.toContain('confirmation_code');
      expect((await lotQuantity(lotId)).quantity).toBe(3);
    });

    it('rejects the same order_id with other data with 409 ORDER_ID_CONFLICT', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      await confirm(body).expect(201);

      const response = await confirm({ ...body, quantity: 1 }).expect(409);

      expect(response.body).toMatchObject({ code: 'ORDER_ID_CONFLICT', details: { order_id: body.order_id } });
      expect((await lotQuantity(lotId)).quantity).toBe(3);
    });

    it('rejects more than is left with 409 INSUFFICIENT_QUANTITY', async () => {
      const lotId = await activeLot({ quantity: 1 });

      const response = await confirm(orderBody(lotId, { quantity: 2 })).expect(409);

      expect(response.body).toMatchObject({
        code: 'INSUFFICIENT_QUANTITY',
        details: { lot_id: lotId, requested: 2, available: 1 },
      });
      expect((await lotQuantity(lotId)).quantity).toBe(1);
    });

    it('marks the lot sold out after the last unit and refuses further orders', async () => {
      const lotId = await activeLot({ quantity: 2 });
      const response = await confirm(orderBody(lotId)).expect(201);
      expect((response.body as ConfirmationBody).remaining_quantity).toBe(0);
      expect(await lotQuantity(lotId)).toEqual({ quantity: 0, status: 'sold_out' });
      const history = await t.pool.query<{ to_status: string; changed_by: string | null }>(
        `SELECT to_status, changed_by FROM lot_status_history WHERE lot_id = $1 ORDER BY id DESC LIMIT 1`,
        [lotId],
      );
      expect(history.rows[0]).toEqual({ to_status: 'sold_out', changed_by: null });

      const refused = await confirm(orderBody(lotId, { quantity: 1 })).expect(409);
      expect(refused.body).toMatchObject({ code: 'LOT_NOT_AVAILABLE', details: { lot_id: lotId, status: 'sold_out' } });
    });

    it('sells the last unit only once when two orders arrive together', async () => {
      const lotId = await activeLot({ quantity: 1 });

      const results = await Promise.all([
        confirm(orderBody(lotId, { quantity: 1 })),
        confirm(orderBody(lotId, { quantity: 1 })),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await lotQuantity(lotId)).toEqual({ quantity: 0, status: 'sold_out' });
    });

    it('answers an unknown lot and a draft with 404 LOT_NOT_FOUND', async () => {
      const unknown = await confirm(orderBody(randomUUID())).expect(404);
      expect((unknown.body as ErrorBody).code).toBe('LOT_NOT_FOUND');

      const draft = await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer())
        .send({ name: 'Чернетка', base_price_minor: 1000, quantity: 3, pickup_from: inHours(1), pickup_to: inHours(2) })
        .expect(201);
      const response = await confirm(orderBody((draft.body as { id: string }).id)).expect(404);
      expect((response.body as ErrorBody).code).toBe('LOT_NOT_FOUND');
    });

    it('rejects another currency with 422 CURRENCY_MISMATCH', async () => {
      const lotId = await activeLot();
      const response = await confirm(orderBody(lotId, { currency: 'EUR' })).expect(422);
      expect(response.body).toMatchObject({ code: 'CURRENCY_MISMATCH', details: { expected: 'UAH', received: 'EUR' } });
    });

    it('rejects a purchase after the pickup window with 422 PICKUP_WINDOW_CLOSED', async () => {
      const lotId = await activeLot();
      await t.pool.query(
        `UPDATE lots SET pickup_from = now() - interval '3 hours', pickup_to = now() - interval '1 hour' WHERE id = $1`,
        [lotId],
      );
      const response = await confirm(orderBody(lotId)).expect(422);
      expect((response.body as ErrorBody).code).toBe('PICKUP_WINDOW_CLOSED');
      expect((await lotQuantity(lotId)).quantity).toBe(5);
    });

    it.each([
      ['quantity 0', { quantity: 0 }],
      ['a fractional price', { unit_price_minor: 10.5 }],
      ['a negative price', { unit_price_minor: -1 }],
      ['an order_id that is not a UUID', { order_id: 'order-1' }],
      ['purchased_at without a time zone', { purchased_at: '2026-10-10T19:05:12' }],
      ['an unknown field', { coupon: 'FREE' }],
    ])('rejects %s with 400 VALIDATION_ERROR', async (_name, overrides) => {
      const lotId = await activeLot();
      const response = await confirm(orderBody(lotId, overrides)).expect(400);
      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /v1/orders/{orderId}/qr', () => {
    it('returns a PNG QR code and the confirmation code, the same on every call', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      const confirmed = (await confirm(body).expect(201)).body as ConfirmationBody;

      const first = await t.http().get(confirmed.qr_path).set(...withKey()).expect(200);
      const second = await t.http().get(confirmed.qr_path).set(...withKey()).expect(200);

      const qr = first.body as QrBody;
      expect(first.headers['cache-control']).toBe('no-store');
      expect(qr).toMatchObject({
        order_id: body.order_id,
        confirmation_code: confirmed.confirmation_code,
        status: 'awaiting_pickup',
        qr_image: { mime_type: 'image/png' },
        venue: { id: venueId, name: 'Пекарня «Жито»' },
      });
      expect(Buffer.from(qr.qr_image.data_base64, 'base64').subarray(0, 8)).toEqual(PNG_SIGNATURE);
      expect(second.body).toEqual(first.body);
    });

    it('answers 404 ORDER_NOT_FOUND to another B2C key, exactly as for an unknown order', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      await confirm(body).expect(201);
      const otherKey = (await createApiKey(t.pool, 'other-partner')).key;

      const response = await t.http().get(`/v1/orders/${body.order_id as string}/qr`).set('X-API-Key', otherKey).expect(404);

      expect(response.body).toMatchObject({ code: 'ORDER_NOT_FOUND', details: { order_id: body.order_id } });
      await t.http().get(`/v1/orders/${body.order_id as string}/qr`).set(...withKey()).expect(200);
    });

    it('answers 404 to every key for an old order that no key was recorded for', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      await confirm(body).expect(201);
      await t.pool.query('UPDATE orders SET api_key_id = NULL WHERE order_id = $1', [body.order_id]);

      await t.http().get(`/v1/orders/${body.order_id as string}/qr`).set(...withKey()).expect(404);
      await confirm(body).expect(409);
    });

    it('answers an unknown order with 404 ORDER_NOT_FOUND', async () => {
      const orderId = randomUUID();
      const response = await t.http().get(`/v1/orders/${orderId}/qr`).set(...withKey()).expect(404);
      expect(response.body).toMatchObject({ code: 'ORDER_NOT_FOUND', details: { order_id: orderId } });
    });

    it('rejects an order id that is not a UUID with 400', async () => {
      await t.http().get('/v1/orders/not-a-uuid/qr').set(...withKey()).expect(400);
    });
  });

  describe('POST /v1/venue/redemptions/lookup', () => {
    it('shows the order by QR token without changing it', async () => {
      const { orderId, token, code } = await placeOrder();

      const response = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ token }).expect(200);

      expect(response.body as PreviewBody).toEqual({
        order_id: orderId,
        confirmation_code: code,
        lot_name: 'Круасан з маслом',
        photo_url: null,
        is_surprise: false,
        surprise_hint: null,
        quantity: 2,
        unit_price_minor: 2700,
        total_minor: 5400,
        currency: 'UAH',
        pickup_from: expect.any(String) as string,
        pickup_to: expect.any(String) as string,
        status: 'awaiting_pickup',
        redeemed_at: null,
      });
    });

    it('finds the order by confirmation code', async () => {
      const { orderId, code } = await placeOrder();
      const response = await t
        .http()
        .post('/v1/venue/redemptions/lookup')
        .set(...bearer())
        .send({ confirmation_code: code })
        .expect(200);
      expect((response.body as PreviewBody).order_id).toBe(orderId);
    });

    it('answers a token of another venue like an unknown one: 404 TOKEN_NOT_FOUND', async () => {
      const { token } = await placeOrder();
      const response = await t
        .http()
        .post('/v1/venue/redemptions/lookup')
        .set(...bearer(otherVenueToken))
        .send({ token })
        .expect(404);
      expect((response.body as ErrorBody).code).toBe('TOKEN_NOT_FOUND');

      const unknown = await t
        .http()
        .post('/v1/venue/redemptions/lookup')
        .set(...bearer())
        .send({ token: 'A'.repeat(43) })
        .expect(404);
      expect((unknown.body as ErrorBody).code).toBe('TOKEN_NOT_FOUND');
    });

    it.each([
      ['neither token nor code', {}],
      ['both token and code', { token: 'A'.repeat(43), confirmation_code: 'K7Q-4M2' }],
      ['a short token', { token: 'abc' }],
      ['a code in lower case', { confirmation_code: 'k7q-4m2' }],
      ['allow_late, which only redeem accepts', { token: 'A'.repeat(43), allow_late: true }],
    ])('rejects %s with 400 VALIDATION_ERROR', async (_name, body) => {
      const response = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send(body).expect(400);
      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });

    it('requires a staff token', async () => {
      await t.http().post('/v1/venue/redemptions/lookup').send({ token: 'A'.repeat(43) }).expect(401);
    });
  });

  describe('POST /v1/venue/redemptions', () => {
    it('gives out the order once; a second scan is 409 TOKEN_ALREADY_USED', async () => {
      const { orderId, token, code } = await placeOrder();

      const response = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(200);

      const redemption = response.body as RedemptionBody;
      expect(redemption).toMatchObject({
        order_id: orderId,
        confirmation_code: code,
        lot_name: 'Круасан з маслом',
        quantity: 2,
        late: false,
      });
      const again = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(409);
      expect(again.body).toMatchObject({ code: 'TOKEN_ALREADY_USED', details: { redeemed_at: redemption.redeemed_at } });

      const preview = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ token }).expect(200);
      expect(preview.body).toMatchObject({ status: 'picked_up', redeemed_at: redemption.redeemed_at });

      const qr = await t.http().get(`/v1/orders/${orderId}/qr`).set(...withKey()).expect(200);
      expect((qr.body as QrBody).status).toBe('picked_up');

      const log = await t.pool.query<{ cashier_id: string; late: boolean }>(
        'SELECT cashier_id, late FROM redemption_log WHERE order_id = $1',
        [orderId],
      );
      expect(log.rows).toEqual([{ cashier_id: cashierId, late: false }]);
    });

    it('gives out the order by confirmation code', async () => {
      const { orderId, code } = await placeOrder();
      const response = await t
        .http()
        .post('/v1/venue/redemptions')
        .set(...bearer())
        .send({ confirmation_code: code })
        .expect(200);
      expect((response.body as RedemptionBody).order_id).toBe(orderId);
    });

    it('lets only one of two simultaneous scans succeed', async () => {
      const { token } = await placeOrder();

      const results = await Promise.all([
        t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }),
        t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('refuses an order after its pickup window with 410 TOKEN_EXPIRED', async () => {
      const { orderId, token } = await placeOrder();
      await expire(orderId);

      const response = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(410);

      expect((response.body as ErrorBody).code).toBe('TOKEN_EXPIRED');
      expect(typeof (response.body as ErrorBody).details?.expired_at).toBe('string');
    });

    it('gives out a late order on purpose with allow_late and marks it late', async () => {
      const { orderId, token } = await placeOrder();
      await expire(orderId);

      const response = await t
        .http()
        .post('/v1/venue/redemptions')
        .set(...bearer())
        .send({ token, allow_late: true })
        .expect(200);

      expect((response.body as RedemptionBody).late).toBe(true);
      const log = await t.pool.query<{ late: boolean }>('SELECT late FROM redemption_log WHERE order_id = $1', [orderId]);
      expect(log.rows[0]?.late).toBe(true);
    });

    it('checks reuse before expiry: a used, expired token is still 409', async () => {
      const { orderId, token } = await placeOrder();
      await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(200);
      await expire(orderId);

      const response = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(409);
      expect((response.body as ErrorBody).code).toBe('TOKEN_ALREADY_USED');
    });

    it('answers a token of another venue with 404 TOKEN_NOT_FOUND and leaves it unused', async () => {
      const { token } = await placeOrder();
      const response = await t
        .http()
        .post('/v1/venue/redemptions')
        .set(...bearer(otherVenueToken))
        .send({ token })
        .expect(404);
      expect((response.body as ErrorBody).code).toBe('TOKEN_NOT_FOUND');
      await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(200);
    });

    it('limits manual code entry to 10 a minute per cashier, shared with lookup', async () => {
      const { token } = await placeOrder();
      for (let i = 0; i < 5; i += 1) {
        await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ confirmation_code: 'AAA-AAA' }).expect(404);
        await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ confirmation_code: 'AAA-AAA' }).expect(404);
      }

      const limited = await t
        .http()
        .post('/v1/venue/redemptions')
        .set(...bearer())
        .send({ confirmation_code: 'AAA-AAA' })
        .expect(429);

      expect((limited.body as ErrorBody).code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      // Scanning the QR code is not limited by manual entry.
      await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(200);
      // Another cashier has a counter of their own.
      await t
        .http()
        .post('/v1/venue/redemptions/lookup')
        .set(...bearer(otherVenueToken))
        .send({ confirmation_code: 'AAA-AAA' })
        .expect(404);
    });

    it('keeps the 10-a-minute code limit under a burst of parallel guesses', async () => {
      const guesses = await Promise.all(
        Array.from({ length: 20 }, () =>
          t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ confirmation_code: 'AAA-AAA' }),
        ),
      );

      const statuses = guesses.map((r) => r.status);
      expect(statuses.filter((s) => s === 404)).toHaveLength(10);
      expect(statuses.filter((s) => s === 429)).toHaveLength(10);
    });

    it('follows a later change of the pickup window: an earlier end makes the token expired', async () => {
      const { orderId, token } = await placeOrder();
      await movePickupTo(orderId, inHours(-0.5));

      const preview = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ token }).expect(200);
      const response = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(410);

      expect((response.body as ErrorBody).details?.expired_at).toBe((preview.body as PreviewBody).pickup_to);
    });

    it('follows a later change of the pickup window: an extended window is not late', async () => {
      const { orderId, token } = await placeOrder();
      await expire(orderId);
      await movePickupTo(orderId, inHours(1));

      const response = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(200);

      expect((response.body as RedemptionBody).late).toBe(false);
    });

    it('answers 410, not 500, when the app clock is behind the database clock at the deadline', async () => {
      const { orderId, token } = await placeOrder();
      await expire(orderId);
      const realNow = Date.now();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(realNow - 2 * HOUR);
      try {
        const response = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token });
        expect(response.status).toBe(410);
        expect((response.body as ErrorBody).code).toBe('TOKEN_EXPIRED');
      } finally {
        clock.mockRestore();
      }
    });

    it('counts only failed code entries: many successful ones are not limited', async () => {
      for (let i = 0; i < 6; i += 1) {
        const { code } = await placeOrder();
        await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ confirmation_code: code }).expect(200);
        await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ confirmation_code: code }).expect(200);
      }

      const { code } = await placeOrder();
      for (let i = 0; i < 10; i += 1) {
        await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ confirmation_code: 'AAA-AAA' }).expect(404);
      }
      // After 10 misses even a correct code waits until the minute ends.
      const limited = await t
        .http()
        .post('/v1/venue/redemptions')
        .set(...bearer())
        .send({ confirmation_code: code })
        .expect(429);
      expect((limited.body as ErrorBody).code).toBe('RATE_LIMITED');
    });

    it('gives a new order another code when its first code is taken in the venue', async () => {
      const lotId = await activeLot();
      const body = orderBody(lotId);
      const wanted = deriveOrderSecrets(process.env.QR_TOKEN_SECRET ?? '', body.order_id as string).code;
      const older = orderBody(lotId);
      await confirm(older).expect(201);
      await t.pool.query('UPDATE orders SET confirmation_code = $1 WHERE order_id = $2', [wanted, older.order_id]);

      const created = await confirm(body).expect(201);
      const code = (created.body as ConfirmationBody).confirmation_code;

      expect(code).not.toBe(wanted);
      expect(code).toMatch(CODE_PATTERN);
      const qr = await t.http().get(`/v1/orders/${body.order_id as string}/qr`).set(...withKey()).expect(200);
      expect((qr.body as QrBody).confirmation_code).toBe(code);
      const byOld = await t.http().post('/v1/venue/redemptions/lookup').set(...bearer()).send({ confirmation_code: wanted }).expect(200);
      expect((byOld.body as PreviewBody).order_id).toBe(older.order_id);
      const byNew = await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ confirmation_code: code }).expect(200);
      expect((byNew.body as RedemptionBody).order_id).toBe(body.order_id);
    });

    it('keeps confirmation codes unique within a venue', async () => {
      const first = await placeOrder();
      const second = await placeOrder();

      await expect(
        t.pool.query('UPDATE orders SET confirmation_code = $1 WHERE order_id = $2', [first.code, second.orderId]),
      ).rejects.toThrow('orders_venue_code_key');
    });

    it('keeps the redemption log append-only', async () => {
      const { orderId, token } = await placeOrder();
      await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token }).expect(200);

      await expect(t.pool.query('DELETE FROM redemption_log WHERE order_id = $1', [orderId])).rejects.toThrow(
        'append-only',
      );
    });
  });

  describe('GET /v1/venue/me/today', () => {
    it('counts the orders this employee gave out today', async () => {
      const first = await placeOrder();
      const second = await placeOrder();
      await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token: first.token }).expect(200);
      await t.http().post('/v1/venue/redemptions').set(...bearer()).send({ token: second.token }).expect(200);

      const mine = await t.http().get('/v1/venue/me/today').set(...bearer()).expect(200);
      const other = await t.http().get('/v1/venue/me/today').set(...bearer(otherVenueToken)).expect(200);

      expect((mine.body as { redeemed_orders: number }).redeemed_orders).toBe(2);
      expect((other.body as { redeemed_orders: number }).redeemed_orders).toBe(0);
    });
  });
});
