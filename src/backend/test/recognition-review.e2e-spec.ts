import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { createApiKey } from '../src/cli/api-key-setup';
import { LotsService } from '../src/lots/lots.service';
import { createTestApp, TestApp } from './support/test-app';

const JOBS_URL = '/v1/venue/recognition-jobs';

interface ItemSeed {
  name: string;
  quantity?: number;
  confidence?: number;
  review?: 'pending_review' | 'auto_accepted' | 'accepted' | 'rejected';
  menuItemId?: string | null;
}
interface ItemRow {
  id: string;
  name: string;
  quantity: number;
  review_status: string;
  menu_item_id: string | null;
  lot_id: string | null;
}
interface LotRow {
  name: string;
  quantity: number;
  base_price_minor: number;
  menu_item_id: string | null;
  status: string;
  pickup_from: Date;
  pickup_to: Date;
}
interface ItemBody {
  id: string;
  name: string;
  quantity: number;
  review_status: string;
  lot_id: string | null;
  menu_item_id: string | null;
}

describe('Recognition review: accept or reject an uncertain item', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  let lotsService: LotsService;
  const menu: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    lotsService = t.app.get(LotsService, { strict: false });
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    const category = await t.pool.query<{ id: string }>(
      `INSERT INTO categories (venue_id, name) VALUES ($1, 'Перші страви') RETURNING id`,
      [venueId],
    );
    const item = await t.pool.query<{ id: string }>(
      `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, allergens)
       VALUES ($1, $2, 'Борщ', 12000, ARRAY['celery']) RETURNING id`,
      [venueId, category.rows[0]?.id],
    );
    menu['Борщ'] = item.rows[0]?.id ?? '';
  });

  async function seedJob(items: ItemSeed[], forVenue = venueId, status = 'needs_review'): Promise<{ jobId: string; itemIds: string[] }> {
    const creator = (await t.pool.query<{ id: string }>('SELECT id FROM users WHERE venue_id = $1 LIMIT 1', [forVenue])).rows[0]?.id;
    const id = (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status, finished_at)
       VALUES ($1, $2, $3, $4, $5, clock_timestamp())`,
      [id, forVenue, creator, `venues/${forVenue}/jobs/${id}.jpg`, status],
    );
    const itemIds: string[] = [];
    for (const [index, item] of items.entries()) {
      const row = await t.pool.query<{ id: string }>(
        `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, menu_item_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [id, forVenue, index + 1, item.name, item.quantity ?? 2, item.confidence ?? 0.5, item.review ?? 'pending_review', item.menuItemId ?? null],
      );
      itemIds.push(row.rows[0]?.id ?? '');
    }
    return { jobId: id, itemIds };
  }

  const review = (jobId: string, itemId: string, body: unknown, bearer = token) =>
    t.http().post(`${JOBS_URL}/${jobId}/items/${itemId}/review`).set('Authorization', `Bearer ${bearer}`).send(body as object);
  const jobStatus = async (id: string): Promise<string> =>
    (await t.pool.query<{ status: string }>('SELECT status FROM recognition_jobs WHERE id = $1', [id])).rows[0]?.status ?? '';
  const itemRow = async (id: string): Promise<ItemRow> =>
    (await t.pool.query<ItemRow>('SELECT id, name, quantity, review_status, menu_item_id, lot_id FROM recognition_items WHERE id = $1', [id])).rows[0] as ItemRow;
  const allLots = async (): Promise<LotRow[]> =>
    (
      await t.pool.query<LotRow>(
        'SELECT name, quantity, base_price_minor, menu_item_id, status, pickup_from, pickup_to FROM lots WHERE venue_id = $1',
        [venueId],
      )
    ).rows;

  describe('accept', () => {
    it('an item with a menu match -> draft at 50 % of the menu price, linked to the menu item, window set', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', quantity: 2, menuItemId: menu['Борщ'] }]);

      const response = await review(jobId, itemIds[0] ?? '', { decision: 'accept' }).expect(200);

      const body = response.body as ItemBody;
      expect(body).toMatchObject({ id: itemIds[0], review_status: 'accepted', menu_item_id: menu['Борщ'], quantity: 2 });
      expect(body.lot_id).toEqual(expect.any(String));
      const lots = await allLots();
      expect(lots).toHaveLength(1);
      expect(lots[0]).toMatchObject({ name: 'Борщ', quantity: 2, base_price_minor: 6000, menu_item_id: menu['Борщ'], status: 'draft' });
      expect(lots[0]?.pickup_to.getTime()).toBeGreaterThan(lots[0]?.pickup_from.getTime() ?? 0);
      expect((await itemRow(itemIds[0] ?? '')).lot_id).toBe(body.lot_id);
      expect(await jobStatus(jobId)).toBe('completed');
    });

    it('with a correction -> quantity 3 and the new name are on the item and on the lot', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ червоний', quantity: 2, menuItemId: menu['Борщ'] }]);

      const response = await review(jobId, itemIds[0] ?? '', { decision: 'accept', name: 'Борщ український', quantity: 3 }).expect(200);

      expect(response.body).toMatchObject({ name: 'Борщ український', quantity: 3, review_status: 'accepted' });
      expect((await allLots())[0]).toMatchObject({ name: 'Борщ український', quantity: 3, base_price_minor: 6000 });
    });

    it('a menu item with base_price_minor not above the menu price -> that price is used', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }, { name: 'Борщ', menuItemId: menu['Борщ'] }]);

      await review(jobId, itemIds[0] ?? '', { decision: 'accept', base_price_minor: 4000 }).expect(200);
      await review(jobId, itemIds[1] ?? '', { decision: 'accept', base_price_minor: 12000 }).expect(200);

      expect((await allLots()).map((l) => l.base_price_minor).sort((a, b) => a - b)).toEqual([4000, 12000]);
    });

    it('a menu item with base_price_minor above the menu price -> 400, item stays pending, no lot', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }]);

      const response = await review(jobId, itemIds[0] ?? '', { decision: 'accept', base_price_minor: 12001 }).expect(400);

      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect((await itemRow(itemIds[0] ?? '')).review_status).toBe('pending_review');
      expect(await allLots()).toEqual([]);
      expect(await jobStatus(jobId)).toBe('needs_review');
    });

    it('an item outside the menu with base_price_minor 9900 -> draft without a menu link', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца', quantity: 1 }]);

      const response = await review(jobId, itemIds[0] ?? '', { decision: 'accept', base_price_minor: 9900 }).expect(200);

      expect(response.body).toMatchObject({ review_status: 'accepted', menu_item_id: null });
      expect((await allLots())[0]).toMatchObject({ name: 'Піца', quantity: 1, base_price_minor: 9900, menu_item_id: null, status: 'draft' });
    });

    it.each([
      ['no price', {}],
      ['price 0', { base_price_minor: 0 }],
    ])('an item outside the menu with %s -> 400, item stays pending', async (_label, extra) => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }]);

      const response = await review(jobId, itemIds[0] ?? '', { decision: 'accept', ...extra }).expect(400);

      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect((await itemRow(itemIds[0] ?? '')).review_status).toBe('pending_review');
      expect(await allLots()).toEqual([]);
    });

    it('a failing createDraft -> 500, everything rolled back, the item can be reviewed again', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }]);
      jest.spyOn(lotsService, 'createDraft').mockRejectedValueOnce(new Error('disk full'));

      await review(jobId, itemIds[0] ?? '', { decision: 'accept' }).expect(500);

      expect(await itemRow(itemIds[0] ?? '')).toMatchObject({ review_status: 'pending_review', lot_id: null });
      expect(await jobStatus(jobId)).toBe('needs_review');
      expect(await allLots()).toEqual([]);

      await review(jobId, itemIds[0] ?? '', { decision: 'accept' }).expect(200);
      expect(await allLots()).toHaveLength(1);
    });

    it('an admin has the same rights', async () => {
      await t.createStaff({ venueId, login: 'admin.petro', role: 'admin' });
      const admin = (await t.login('admin.petro')).access_token;
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }]);

      await review(jobId, itemIds[0] ?? '', { decision: 'accept' }, admin).expect(200);
    });
  });

  describe('reject', () => {
    it('reject -> rejected, no lot; the job stays needs_review while another item waits, then completes', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }, { name: 'Суші' }]);

      const first = await review(jobId, itemIds[0] ?? '', { decision: 'reject' }).expect(200);
      expect(first.body).toMatchObject({ review_status: 'rejected', lot_id: null });
      expect(await jobStatus(jobId)).toBe('needs_review');

      await review(jobId, itemIds[1] ?? '', { decision: 'reject' }).expect(200);
      expect(await jobStatus(jobId)).toBe('completed');
      expect(await allLots()).toEqual([]);
    });

    it('auto-accepted items do not block completion', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', review: 'auto_accepted', menuItemId: menu['Борщ'] }, { name: 'Піца' }]);

      await review(jobId, itemIds[1] ?? '', { decision: 'reject' }).expect(200);

      expect(await jobStatus(jobId)).toBe('completed');
    });
  });

  describe('already decided', () => {
    it.each(['accept', 'reject'])('a second %s after accept -> 409 ITEM_ALREADY_REVIEWED, one lot', async (decision) => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }, { name: 'Піца' }]);
      await review(jobId, itemIds[0] ?? '', { decision: 'accept' }).expect(200);

      const response = await review(jobId, itemIds[0] ?? '', { decision }).expect(409);

      expect(response.body).toMatchObject({ code: 'ITEM_ALREADY_REVIEWED' });
      expect(await allLots()).toHaveLength(1);
    });

    it.each(['accept', 'reject'])('a second %s after reject -> 409', async (decision) => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }, { name: 'Суші' }]);
      await review(jobId, itemIds[0] ?? '', { decision: 'reject' }).expect(200);

      await review(jobId, itemIds[0] ?? '', { decision, base_price_minor: 5000 }).expect(409);

      expect(await allLots()).toEqual([]);
    });

    it('an auto-accepted item cannot be reviewed -> 409', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', review: 'auto_accepted', menuItemId: menu['Борщ'] }]);

      await review(jobId, itemIds[0] ?? '', { decision: 'reject' }).expect(409);
    });
  });

  describe('not found', () => {
    it('a job of another venue -> 404, nothing changes', async () => {
      const other = await t.createVenue({ name: 'Інша пекарня' });
      await t.createStaff({ venueId: other, login: 'cashier.other', role: 'cashier' });
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }], other);

      await review(jobId, itemIds[0] ?? '', { decision: 'reject' }).expect(404);

      expect((await itemRow(itemIds[0] ?? '')).review_status).toBe('pending_review');
    });

    it('an unknown job, an unknown item and an item of another job -> 404', async () => {
      const a = await seedJob([{ name: 'Піца' }]);
      const b = await seedJob([{ name: 'Суші' }]);

      await review(randomUUID(), a.itemIds[0] ?? '', { decision: 'reject' }).expect(404);
      await review(a.jobId, randomUUID(), { decision: 'reject' }).expect(404);
      await review(a.jobId, b.itemIds[0] ?? '', { decision: 'reject' }).expect(404);

      expect((await itemRow(b.itemIds[0] ?? '')).review_status).toBe('pending_review');
    });

    it('ids that are not UUIDs -> 400', async () => {
      await review('nope', randomUUID(), { decision: 'reject' }).expect(400);
      await review(randomUUID(), 'nope', { decision: 'reject' }).expect(400);
    });
  });

  describe('access', () => {
    it('401 without a token, with a forged token and with a B2C key', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }]);
      const url = `${JOBS_URL}/${jobId}/items/${itemIds[0] ?? ''}/review`;
      await t.http().post(url).send({ decision: 'reject' }).expect(401);
      await review(jobId, itemIds[0] ?? '', { decision: 'reject' }, 'forged.token.value').expect(401);
      const key = (await createApiKey(t.pool, 'b2c-module')).key;
      const response = await t.http().post(url).set('X-API-Key', key).send({ decision: 'reject' }).expect(401);
      expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
      expect((await itemRow(itemIds[0] ?? '')).review_status).toBe('pending_review');
    });

    it('401 for a token with a role outside admin and cashier', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }]);
      const signed = await new JwtService().signAsync(
        { sub: randomUUID(), role: 'customer', venue_id: venueId },
        { privateKey: t.privateKey, algorithm: 'RS256', expiresIn: 600 },
      );
      await review(jobId, itemIds[0] ?? '', { decision: 'reject' }, signed).expect(401);
    });
  });

  describe('invalid bodies -> 400 VALIDATION_ERROR, nothing changes', () => {
    it.each([
      ['no body', undefined],
      ['no decision', { name: 'Піца' }],
      ['an unknown decision', { decision: 'maybe' }],
      ['an unknown field', { decision: 'accept', base_price_minor: 100, colour: 'red' }],
      ['an empty name', { decision: 'accept', base_price_minor: 100, name: '' }],
      ['a name of 201 characters', { decision: 'accept', base_price_minor: 100, name: 'я'.repeat(201) }],
      ['quantity 0', { decision: 'accept', base_price_minor: 100, quantity: 0 }],
      ['quantity 1.5', { decision: 'accept', base_price_minor: 100, quantity: 1.5 }],
      ['quantity 100001', { decision: 'accept', base_price_minor: 100, quantity: 100001 }],
      ['quantity as a string', { decision: 'accept', base_price_minor: 100, quantity: '3' }],
      ['price 1.5', { decision: 'accept', base_price_minor: 1.5 }],
      ['price -5', { decision: 'accept', base_price_minor: -5 }],
      ['reject with a name', { decision: 'reject', name: 'Піца' }],
      ['reject with a quantity', { decision: 'reject', quantity: 2 }],
      ['reject with a price', { decision: 'reject', base_price_minor: 100 }],
    ])('%s', async (_label, body) => {
      const { jobId, itemIds } = await seedJob([{ name: 'Піца' }]);

      const response = await review(jobId, itemIds[0] ?? '', body).expect(400);

      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect((await itemRow(itemIds[0] ?? '')).review_status).toBe('pending_review');
      expect(await allLots()).toEqual([]);
    });
  });

  describe('concurrency', () => {
    it('20 times: the last two items decided in parallel -> the job is always completed', async () => {
      for (let round = 0; round < 20; round += 1) {
        const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }, { name: 'Піца' }]);

        const [a, b] = await Promise.all([
          review(jobId, itemIds[0] ?? '', { decision: 'accept' }),
          review(jobId, itemIds[1] ?? '', { decision: 'reject' }),
        ]);

        expect([a.status, b.status]).toEqual([200, 200]);
        expect(await jobStatus(jobId)).toBe('completed');
      }
    });

    it('two parallel accepts of one item -> one 200, one 409, one lot', async () => {
      const { jobId, itemIds } = await seedJob([{ name: 'Борщ', menuItemId: menu['Борщ'] }, { name: 'Піца' }]);

      const results = await Promise.all([
        review(jobId, itemIds[0] ?? '', { decision: 'accept' }),
        review(jobId, itemIds[0] ?? '', { decision: 'accept' }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await allLots()).toHaveLength(1);
    });
  });
});
