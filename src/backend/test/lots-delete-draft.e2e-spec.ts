import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '../src/auth/password-hasher';
import { createOperator } from '../src/platform/platform-setup';
import type { ImageStoragePort } from '../src/storage/image-storage.port';
import { IMAGE_STORAGE } from '../src/storage/storage.tokens';
import { jpegWithExif } from './support/image-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface Lot {
  id: string;
  status: string;
}

interface ErrorBody {
  code: string;
  details?: { current?: string };
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

/** Deleting a draft lot (Maria, 2026-12-31): only drafts; a published lot is kept for orders, receipts and analytics. */
describe('DELETE /v1/venue/lots/:lotId (draft only)', () => {
  let t: TestApp;
  let venueId: string;
  let cashierId: string;
  let token: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
  });

  const bearer = (accessToken = token): [string, string] => ['Authorization', `Bearer ${accessToken}`];
  const create = async (overrides: Record<string, unknown> = {}): Promise<Lot> =>
    (
      await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer())
        .send({ name: 'Круасан', base_price_minor: 4500, quantity: 3, pickup_from: inHours(1), pickup_to: inHours(3), ...overrides })
        .expect(201)
    ).body as Lot;
  const remove = (lotId: string, accessToken = token) => t.http().delete(`/v1/venue/lots/${lotId}`).set(...bearer(accessToken));
  const count = async (sql: string, params: unknown[]): Promise<number> =>
    Number((await t.pool.query<{ n: string }>(sql, params)).rows[0]?.n);

  it('deletes a draft of the venue with its bundle items and status history; the lot is gone', async () => {
    const lot = await create({ bundle_items: [{ name: 'Круасан', quantity: 2 }, { name: 'Кава', quantity: 1 }], regular_price_minor: 9000 });

    const response = await remove(lot.id).expect(204);
    expect(response.text).toBe('');

    await t.http().get(`/v1/venue/lots/${lot.id}`).set(...bearer()).expect(404);
    expect(await count('SELECT count(*) AS n FROM lots WHERE id = $1', [lot.id])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM lot_bundle_items WHERE lot_id = $1', [lot.id])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM lot_status_history WHERE lot_id = $1', [lot.id])).toBe(0);
    const list = (await t.http().get('/v1/venue/lots').set(...bearer()).expect(200)).body as { items: Lot[] };
    expect(list.items.map((item) => item.id)).not.toContain(lot.id);
  });

  it('an admin of the venue may delete a draft too', async () => {
    await t.createStaff({ venueId, login: 'admin.ivan', role: 'admin' });
    const adminToken = (await t.login('admin.ivan')).access_token;
    const lot = await create();
    await remove(lot.id, adminToken).expect(204);
  });

  it('removes the own photo of the draft from the storage', async () => {
    const lot = await create();
    const jpeg = await jpegWithExif(800, 600);
    await t
      .http()
      .put(`/v1/venue/lots/${lot.id}/photo`)
      .set(...bearer())
      .attach('image', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(200);
    const key = (await t.pool.query<{ photo_key: string }>('SELECT photo_key FROM lots WHERE id = $1', [lot.id])).rows[0]?.photo_key ?? '';
    const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
    expect(await storage.get(key)).not.toBeNull();

    await remove(lot.id).expect(204);

    expect(await storage.get(key)).toBeNull();
  });

  it('removes the menu items of a surprise draft', async () => {
    const lot = await create();
    const category = await t.pool.query<{ id: string }>("INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id", [venueId]);
    const item = await t.pool.query<{ id: string }>(
      "INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, 'Булочка', 3000) RETURNING id",
      [venueId, category.rows[0]?.id],
    );
    await t.pool.query(
      `UPDATE lots SET is_surprise = true, estimated_value_minor = 9000, surprise_hint = 'Випічка', reference_price_minor = NULL
       WHERE id = $1`,
      [lot.id],
    );
    await t.pool.query('INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) VALUES ($1, $2, $3)', [venueId, lot.id, item.rows[0]?.id]);

    await remove(lot.id).expect(204);

    expect(await count('SELECT count(*) AS n FROM lot_surprise_items WHERE lot_id = $1', [lot.id])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM menu_items WHERE venue_id = $1', [venueId])).toBe(1);
  });

  it('keeps the Snap & Sell history: the recognised item stays, only its link to the lot is cleared', async () => {
    const lot = await create();
    const jobId = randomUUID();
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status, finished_at)
       VALUES ($1, $2, $3, 'venues/x/jobs/y.jpg', 'completed', clock_timestamp())`,
      [jobId, venueId, cashierId],
    );
    await t.pool.query(
      `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, lot_id)
       VALUES ($1, $2, 1, 'Круасан', 3, 0.95, 'auto_accepted', $3)`,
      [jobId, venueId, lot.id],
    );

    await remove(lot.id).expect(204);

    const items = await t.pool.query<{ lot_id: string | null; review_status: string }>(
      'SELECT lot_id, review_status FROM recognition_items WHERE job_id = $1',
      [jobId],
    );
    expect(items.rows).toEqual([{ lot_id: null, review_status: 'auto_accepted' }]);
    expect(await count("SELECT count(*) AS n FROM recognition_jobs WHERE id = $1 AND status = 'completed'", [jobId])).toBe(1);
    const job = await t.http().get(`/v1/venue/recognition-jobs/${jobId}`).set(...bearer()).expect(200);
    expect((job.body as { items: { lot_id: string | null }[] }).items[0]?.lot_id).toBeNull();
  });

  it.each(['active', 'withdrawn', 'sold_out'])('refuses to delete a %s lot with 409 LOT_NOT_DRAFT and keeps it', async (status) => {
    const lot = await create();
    await t.pool.query('UPDATE lots SET status = $2::lot_status, published_at = now() WHERE id = $1', [lot.id, status]);

    const response = await remove(lot.id).expect(409);

    expect(response.body as ErrorBody).toMatchObject({ code: 'LOT_NOT_DRAFT', details: { current: status } });
    expect(await count('SELECT count(*) AS n FROM lots WHERE id = $1', [lot.id])).toBe(1);
  });

  it('refuses a draft that somehow has orders with 409 LOT_HAS_ORDERS', async () => {
    const lot = await create();
    await t.pool.query(
      `INSERT INTO orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at, request_hash,
                           confirmation_code, remaining_quantity)
       VALUES ($1, $2, $3, 1, 4500, 'UAH', now(), '\\x00', 'ABC12345', 2)`,
      [randomUUID(), venueId, lot.id],
    );

    const response = await remove(lot.id).expect(409);

    expect((response.body as ErrorBody).code).toBe('LOT_HAS_ORDERS');
    expect(await count('SELECT count(*) AS n FROM lots WHERE id = $1', [lot.id])).toBe(1);
  });

  it('answers 404 for a draft of another venue, like for a missing lot, and keeps it', async () => {
    const otherVenue = await t.createVenue({ name: 'Інша пекарня' });
    await t.createStaff({ venueId: otherVenue, login: 'cashier.petro', role: 'cashier' });
    const otherToken = (await t.login('cashier.petro')).access_token;
    const lot = await create();

    await remove(lot.id, otherToken).expect(404);
    expect(await count('SELECT count(*) AS n FROM lots WHERE id = $1', [lot.id])).toBe(1);
  });

  it('answers 404 to a repeated delete and to an unknown id', async () => {
    const lot = await create();
    await remove(lot.id).expect(204);
    await remove(lot.id).expect(404);
    await remove(randomUUID()).expect(404);
  });

  it('answers 400 to an id that is not a UUID', async () => {
    await remove('not-a-uuid').expect(400);
  });

  it('refuses a platform operator with 403 and a request without a token with 401', async () => {
    const lot = await create();
    await createOperator(t.pool, t.app.get(PasswordHasher), { login: 'operator.ira', displayName: 'Ірина', password: 'operator-secret-pass' });
    const operatorToken = (await t.login('operator.ira', 'operator-secret-pass')).access_token;

    await remove(lot.id, operatorToken).expect(403);
    await t.http().delete(`/v1/venue/lots/${lot.id}`).expect(401);
    expect(await count('SELECT count(*) AS n FROM lots WHERE id = $1', [lot.id])).toBe(1);
  });
});
