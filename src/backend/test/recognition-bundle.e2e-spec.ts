import { createTestApp, TestApp } from './support/test-app';

const JOBS_URL = '/v1/venue/recognition-jobs';

interface Seed {
  name: string;
  category: string;
  price: number;
  quantity: number;
  review?: 'auto_accepted' | 'pending_review';
}
interface BundleBody {
  name: string;
  items: { name: string; quantity: number }[];
  quantity: number;
  price_minor: number;
  regular_price_minor: number;
}
interface JobBody {
  bundle_suggestion: BundleBody | null;
}

describe('Recognition: bundle suggestion in the job', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  const categories: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    for (const name of ['Перші', 'Напої', 'Десерти']) {
      const row = await t.pool.query<{ id: string }>(
        'INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id',
        [venueId, name],
      );
      categories[name] = row.rows[0]?.id ?? '';
    }
  });

  async function pair(a: string, b: string, forVenue = venueId): Promise<void> {
    const [first, second] = [categories[a] ?? '', categories[b] ?? ''].sort();
    await t.pool.query('INSERT INTO category_pairs (venue_id, category_a_id, category_b_id) VALUES ($1, $2, $3)', [
      forVenue,
      first,
      second,
    ]);
  }

  async function seedJob(items: Seed[], forVenue = venueId): Promise<string> {
    const creator = (await t.pool.query<{ id: string }>('SELECT id FROM users WHERE venue_id = $1 LIMIT 1', [forVenue])).rows[0]?.id;
    const id = (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status, finished_at)
       VALUES ($1, $2, $3, $4, 'completed', clock_timestamp())`,
      [id, forVenue, creator, `venues/${forVenue}/jobs/${id}.jpg`],
    );
    for (const [index, item] of items.entries()) {
      const menu = await t.pool.query<{ id: string }>(
        `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, $3, $4) RETURNING id`,
        [forVenue, categories[item.category], item.name, item.price],
      );
      await t.pool.query(
        `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, menu_item_id)
         VALUES ($1, $2, $3, $4, $5, 0.95, $6, $7)`,
        [id, forVenue, index + 1, item.name, item.quantity, item.review ?? 'auto_accepted', menu.rows[0]?.id],
      );
    }
    return id;
  }

  const get = (jobId: string, bearer = token) => t.http().get(`${JOBS_URL}/${jobId}`).set('Authorization', `Bearer ${bearer}`);
  const lotCount = async (): Promise<number> =>
    Number((await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM lots WHERE venue_id = $1', [venueId])).rows[0]?.n);

  it('a paired couple -> a set; the minimum quantity, summed prices; GET writes no lots', async () => {
    await pair('Перші', 'Напої');
    const jobId = await seedJob([
      { name: 'Борщ', category: 'Перші', price: 12000, quantity: 3 },
      { name: 'Компот', category: 'Напої', price: 4000, quantity: 5 },
    ]);
    const before = await lotCount();

    const response = await get(jobId).expect(200);

    expect((response.body as JobBody).bundle_suggestion).toEqual({
      name: 'Сет «Борщ + Компот»',
      items: [
        { name: 'Борщ', quantity: 1 },
        { name: 'Компот', quantity: 1 },
      ],
      quantity: 3,
      regular_price_minor: 16000,
      price_minor: 8000,
    });
    expect(await lotCount()).toBe(before);
  });

  it('three categories with all three pairs -> a set of three', async () => {
    await pair('Перші', 'Напої');
    await pair('Напої', 'Десерти');
    await pair('Перші', 'Десерти');
    const jobId = await seedJob([
      { name: 'Борщ', category: 'Перші', price: 12000, quantity: 4 },
      { name: 'Компот', category: 'Напої', price: 4000, quantity: 4 },
      { name: 'Медовик', category: 'Десерти', price: 8000, quantity: 6 },
    ]);

    const body = (await get(jobId).expect(200)).body as JobBody;

    expect(body.bundle_suggestion?.items).toHaveLength(3);
    expect(body.bundle_suggestion).toMatchObject({ name: 'Сет «Борщ + Компот + Медовик»', quantity: 4, regular_price_minor: 24000, price_minor: 12000 });
  });

  it('no pair, a single item, or only a pending item -> null', async () => {
    const noPair = await seedJob([
      { name: 'Борщ', category: 'Перші', price: 12000, quantity: 3 },
      { name: 'Компот', category: 'Напої', price: 4000, quantity: 5 },
    ]);
    expect(((await get(noPair).expect(200)).body as JobBody).bundle_suggestion).toBeNull();

    await pair('Перші', 'Напої');
    const single = await seedJob([{ name: 'Суп', category: 'Перші', price: 9000, quantity: 3 }]);
    expect(((await get(single).expect(200)).body as JobBody).bundle_suggestion).toBeNull();

    const pending = await seedJob([
      { name: 'Борщ2', category: 'Перші', price: 12000, quantity: 3 },
      { name: 'Компот2', category: 'Напої', price: 4000, quantity: 5, review: 'pending_review' },
    ]);
    expect(((await get(pending).expect(200)).body as JobBody).bundle_suggestion).toBeNull();
  });

  it('the suggestion can be created as a lot via POST /v1/venue/lots with bundle_items -> 201', async () => {
    await pair('Перші', 'Напої');
    const jobId = await seedJob([
      { name: 'Борщ', category: 'Перші', price: 12000, quantity: 3 },
      { name: 'Компот', category: 'Напої', price: 4000, quantity: 5 },
    ]);
    const suggestion = ((await get(jobId).expect(200)).body as JobBody).bundle_suggestion as BundleBody;
    const from = new Date(Date.now() + 3_600_000).toISOString();
    const to = new Date(Date.now() + 7_200_000).toISOString();

    const response = await t
      .http()
      .post('/v1/venue/lots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: suggestion.name,
        base_price_minor: suggestion.price_minor,
        quantity: suggestion.quantity,
        pickup_from: from,
        pickup_to: to,
        bundle_items: suggestion.items,
      });

    expect(response.status).toBe(201);
  });

  it('a token of another venue -> 404', async () => {
    const other = await t.createVenue();
    await t.createStaff({ venueId: other, login: 'cashier.other', role: 'cashier' });
    const otherToken = (await t.login('cashier.other')).access_token;
    const jobId = await seedJob([{ name: 'Борщ', category: 'Перші', price: 12000, quantity: 3 }]);

    await get(jobId, otherToken).expect(404);
  });
});
