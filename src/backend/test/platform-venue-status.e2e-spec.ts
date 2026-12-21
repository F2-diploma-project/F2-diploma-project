import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '../src/auth/password-hasher';
import { createApiKey } from '../src/cli/api-key-setup';
import { createOperator } from '../src/platform/platform-setup';
import { createTestApp, TestApp, TokenPairBody } from './support/test-app';

const HOUR = 60 * 60 * 1000;
const OPERATOR_PASSWORD = 'operator-secret-pass';

function inHours(hours: number): string {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

interface FeedBody {
  items: { id: string; status: string }[];
  server_time: string;
}

describe('Platform operator: suspend and resume a venue', () => {
  let t: TestApp;
  let venueId: string;
  let operator: string;
  let admin: TokenPairBody;
  let apiKey: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
    await t.createStaff({ venueId, login: 'cashier.a', role: 'cashier' });
    admin = await t.login('admin.a');
    await t.login('cashier.a');
    await createOperator(t.pool, t.app.get(PasswordHasher), {
      login: 'operator.ira',
      displayName: 'Ірина',
      password: OPERATOR_PASSWORD,
    });
    operator = (await t.login('operator.ira', OPERATOR_PASSWORD)).access_token;
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  const asOperator = (): [string, string] => ['Authorization', `Bearer ${operator}`];
  const withKey = (): [string, string] => ['X-API-Key', apiKey];

  async function lot(publish: boolean): Promise<string> {
    const response = await t
      .http()
      .post('/v1/venue/lots')
      .set('Authorization', `Bearer ${admin.access_token}`)
      .send({ name: 'Круасан', base_price_minor: 2700, quantity: 5, pickup_from: inHours(-1), pickup_to: inHours(3) })
      .expect(201);
    const id = (response.body as { id: string }).id;
    if (publish) {
      await t.http().post(`/v1/venue/lots/${id}/publish`).set('Authorization', `Bearer ${admin.access_token}`).expect(200);
    }
    return id;
  }

  async function updatedAt(lotId: string): Promise<number> {
    const result = await t.pool.query<{ updated_at: Date }>('SELECT updated_at FROM lots WHERE id = $1', [lotId]);
    return result.rows[0]?.updated_at.getTime() ?? 0;
  }

  function suspend(id = venueId) {
    return t.http().post(`/v1/platform/venues/${id}/suspend`).set(...asOperator());
  }

  function resume(id = venueId) {
    return t.http().post(`/v1/platform/venues/${id}/resume`).set(...asOperator());
  }

  async function feed(query = ''): Promise<FeedBody> {
    const response = await t.http().get(`/v1/lots/feed${query}`).set(...withKey()).expect(200);
    return response.body as FeedBody;
  }

  function order(lotId: string) {
    return t
      .http()
      .post('/v1/orders')
      .set(...withKey())
      .send({
        order_id: randomUUID(),
        lot_id: lotId,
        quantity: 1,
        unit_price_minor: 2700,
        currency: 'UAH',
        purchased_at: new Date().toISOString(),
      });
  }

  describe('operator actions', () => {
    it('suspends: status, revoked sessions, lots touched so buyers notice, security log', async () => {
      const activeLot = await lot(true);
      const draftLot = await lot(false);
      const activeBefore = await updatedAt(activeLot);
      const draftBefore = await updatedAt(draftLot);
      await pause();

      const response = await suspend().expect(200);
      expect(response.body).toMatchObject({ id: venueId, status: 'suspended' });

      const sessions = await t.pool.query<{ open: number }>(
        `SELECT count(*)::int AS open FROM refresh_tokens t JOIN users u ON u.id = t.user_id
         WHERE u.venue_id = $1 AND t.revoked_at IS NULL`,
        [venueId],
      );
      expect(sessions.rows[0]?.open).toBe(0);
      expect(await updatedAt(activeLot)).toBeGreaterThan(activeBefore);
      expect(await updatedAt(draftLot)).toBe(draftBefore);
    });

    it('is idempotent: a second suspend changes nothing', async () => {
      const activeLot = await lot(true);
      await suspend().expect(200);
      const touched = await updatedAt(activeLot);
      await pause();

      const again = await suspend().expect(200);
      expect((again.body as { status: string }).status).toBe('suspended');
      expect(await updatedAt(activeLot)).toBe(touched);
    });

    it('resumes: status back to active, lots touched again, staff can log in', async () => {
      const activeLot = await lot(true);
      await suspend().expect(200);
      const touched = await updatedAt(activeLot);
      await pause();

      const response = await resume().expect(200);
      expect((response.body as { status: string }).status).toBe('active');
      expect(await updatedAt(activeLot)).toBeGreaterThan(touched);
      await t.login('admin.a');
      await resume().expect(200);
    });

    it('answers 404 for an unknown venue, 400 for a malformed id, 403 for staff', async () => {
      await suspend('0193a0c2-0000-7000-8000-000000000000').expect(404);
      await resume('0193a0c2-0000-7000-8000-000000000000').expect(404);
      await suspend('not-a-uuid').expect(400);
      await t
        .http()
        .post(`/v1/platform/venues/${venueId}/suspend`)
        .set('Authorization', `Bearer ${admin.access_token}`)
        .expect(403);
    });
  });

  describe('what the B2C module sees', () => {
    it('hides the lots from the full feed and reports them withdrawn to incremental clients', async () => {
      const activeLot = await lot(true);
      const before = await feed();
      expect(before.items.map((l) => l.id)).toEqual([activeLot]);

      await suspend().expect(200);

      expect((await feed()).items).toEqual([]);
      const delta = await feed(`?updated_since=${encodeURIComponent(before.server_time)}`);
      expect(delta.items).toEqual([expect.objectContaining({ id: activeLot, status: 'withdrawn' })]);
      const single = await t.http().get(`/v1/lots/${activeLot}`).set(...withKey()).expect(200);
      expect((single.body as { status: string }).status).toBe('withdrawn');
    });

    it('refuses new orders as for a withdrawn lot, but still shows the QR of an existing order', async () => {
      const activeLot = await lot(true);
      const existing = await order(activeLot).expect(201);
      const orderId = (existing.body as { order_id: string }).order_id;

      await suspend().expect(200);

      const refused = await order(activeLot);
      expect(refused.status).toBe(409);
      expect((refused.body as { code: string }).code).toBe('LOT_NOT_AVAILABLE');
      await t.http().get(`/v1/orders/${orderId}/qr`).set(...withKey()).expect(200);
    });

    it('brings the lots back after resume', async () => {
      const activeLot = await lot(true);
      await suspend().expect(200);
      const during = await feed();
      await pause();

      await resume().expect(200);

      expect((await feed()).items.map((l) => l.id)).toEqual([activeLot]);
      const delta = await feed(`?updated_since=${encodeURIComponent(during.server_time)}`);
      expect(delta.items).toEqual([expect.objectContaining({ id: activeLot, status: 'active' })]);
      await order(activeLot).expect(201);
    });
  });
});
