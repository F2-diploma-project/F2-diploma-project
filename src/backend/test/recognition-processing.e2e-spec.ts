import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { validateWorkerEnv } from '../src/config/env';
import { LotsService } from '../src/lots/lots.service';
import { ProcessRecognitionUseCase } from '../src/recognition-worker/process-recognition.use-case';
import { FakeVisionAdapter, FakeVisionStep } from '../src/recognition-worker/vision/fake-vision.adapter';
import { VisionPort, VisionRecognizeInput, VisionRecognizeResult } from '../src/recognition-worker/vision/vision.port';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const JOBS_URL = '/v1/venue/recognition-jobs';
const dish = (name: string, quantity: number, confidence: number) => ({ name, quantity, confidence, box: null });

interface ItemRow {
  position: number;
  name: string;
  quantity: number;
  review_status: string;
  menu_item_id: string | null;
  lot_id: string | null;
}
interface JobRow {
  status: string;
  error_code: string | null;
  attempts: number;
  finished_at: Date | null;
}
interface LotBody {
  id: string;
  name: string;
  quantity: number;
  base_price_minor: number;
  menu_item_id: string | null;
  pickup_from: string;
  pickup_to: string;
  version: number;
  status: string;
}

describe('Recognition processing: Vision reply -> items and draft lots', () => {
  const env = validateWorkerEnv(process.env);
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
  let t: TestApp;
  let worker: TestWorker;
  let useCase: ProcessRecognitionUseCase;
  let lotsService: LotsService;
  let fake: FakeVisionAdapter;
  const vision: VisionPort = {
    recognize: (input: VisionRecognizeInput): Promise<VisionRecognizeResult> => fake.recognize(input),
  };

  let venueId: string;
  let userId: string;
  let token: string;
  let jpeg: Buffer;
  const menu: Record<string, string> = {};

  const script = (...steps: FakeVisionStep[]): void => {
    fake = new FakeVisionAdapter(steps);
  };
  const reply = (raw: unknown): FakeVisionStep => ({ raw });

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker(vision);
    useCase = worker.context.get(ProcessRecognitionUseCase, { strict: false });
    lotsService = worker.context.get(LotsService, { strict: false });
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c08040' } }).jpeg().toBuffer();
  });

  afterAll(async () => {
    await worker.close();
    await t.close();
    s3.destroy();
  });

  async function addMenuItem(name: string, price: number): Promise<void> {
    const category = await t.pool.query<{ id: string }>(
      `INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id`,
      [venueId, `Категорія ${name}`],
    );
    const item = await t.pool.query<{ id: string }>(
      'INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, $3, $4) RETURNING id',
      [venueId, category.rows[0]?.id, name, price],
    );
    menu[name] = item.rows[0]?.id ?? '';
  }

  beforeEach(async () => {
    jest.restoreAllMocks();
    await t.reset();
    script();
    venueId = await t.createVenue();
    userId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    await addMenuItem('Борщ', 12000);
    await addMenuItem('Плов', 15000);
  });

  /** A queued job row with its photo in the storage, made without the queue: the test runs the use case itself. */
  async function seedJob(createdAt?: Date): Promise<string> {
    const id = (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
    const key = `venues/${venueId}/jobs/${id}.jpg`;
    await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: jpeg, ContentType: 'image/jpeg' }));
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status, created_at)
       VALUES ($1, $2, $3, $4, 'queued', COALESCE($5, clock_timestamp()))`,
      [id, venueId, userId, key, createdAt ?? null],
    );
    return id;
  }
  const job = async (id: string): Promise<JobRow> =>
    (await t.pool.query<JobRow>('SELECT status, error_code, attempts, finished_at FROM recognition_jobs WHERE id = $1', [id])).rows[0] as JobRow;
  const items = async (id: string): Promise<ItemRow[]> =>
    (
      await t.pool.query<ItemRow>(
        'SELECT position, name, quantity, review_status, menu_item_id, lot_id FROM recognition_items WHERE job_id = $1 ORDER BY position',
        [id],
      )
    ).rows;
  const lotCount = async (): Promise<number> =>
    Number((await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM lots WHERE venue_id = $1', [venueId])).rows[0]?.n);
  const lots = async (): Promise<LotBody[]> =>
    (
      (await t.http().get('/v1/venue/lots?status=draft').set('Authorization', `Bearer ${token}`).expect(200)).body as {
        items: LotBody[];
      }
    ).items;

  it('Borscht x2 (0.9) and Plov x1 (0.8) -> completed, drafts at 50 % with the menu link; menu prices untouched', async () => {
    script(reply([dish('Борщ', 2, 0.9), dish('Плов', 1, 0.8)]));
    const id = await seedJob();

    await useCase.run(id);

    const j = await job(id);
    expect(j.status).toBe('completed');
    expect(j.finished_at).not.toBeNull();
    expect(j.attempts).toBe(1);
    const rows = await items(id);
    expect(rows.map((r) => [r.position, r.review_status, r.menu_item_id])).toEqual([
      [1, 'auto_accepted', menu['Борщ']],
      [2, 'auto_accepted', menu['Плов']],
    ]);
    const byMenu = new Map((await lots()).map((l) => [l.menu_item_id, l]));
    expect(byMenu.get(menu['Борщ'] ?? '')).toMatchObject({ base_price_minor: 6000, quantity: 2, status: 'draft' });
    expect(byMenu.get(menu['Плов'] ?? '')).toMatchObject({ base_price_minor: 7500, quantity: 1 });
    const prices = await t.pool.query<{ name: string; base_price_minor: number }>(
      'SELECT name, base_price_minor FROM menu_items WHERE venue_id = $1 ORDER BY name',
      [venueId],
    );
    expect(prices.rows).toEqual([
      { name: 'Борщ', base_price_minor: 12000 },
      { name: 'Плов', base_price_minor: 15000 },
    ]);
    expect(rows.map((r) => r.lot_id)).toEqual(expect.arrayContaining([expect.any(String), expect.any(String)]));
  });

  it('a mixed reply -> needs_review with 1 lot and 2 pending items', async () => {
    script(reply([dish('Борщ', 1, 0.9), dish('Плов', 1, 0.5), dish('Невідома страва', 1, 0.9)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await job(id)).status).toBe('needs_review');
    expect((await items(id)).map((r) => r.review_status)).toEqual(['auto_accepted', 'pending_review', 'pending_review']);
    expect(await lotCount()).toBe(1);
  });

  it('names that are all outside the menu -> 0 lots, items pending, needs_review', async () => {
    script(reply([dish('Піца', 1, 0.9), dish('Суші', 2, 0.8)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await job(id)).status).toBe('needs_review');
    expect((await items(id)).map((r) => [r.review_status, r.menu_item_id, r.lot_id])).toEqual([
      ['pending_review', null, null],
      ['pending_review', null, null],
    ]);
    expect(await lotCount()).toBe(0);
  });

  it('a dish outside the menu with confidence 0.95 is still pending_review (FR-11)', async () => {
    script(reply([dish('Піца', 1, 0.95)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await items(id))[0]).toMatchObject({ review_status: 'pending_review', lot_id: null });
    expect(await lotCount()).toBe(0);
  });

  it('matches the menu name ignoring case and extra spaces', async () => {
    script(reply([dish('  боРЩ ', 1, 0.9)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await items(id))[0]).toMatchObject({ review_status: 'auto_accepted', menu_item_id: menu['Борщ'] });
  });

  it('an all-spaces name is kept as a pending item and creates no draft', async () => {
    script(reply([dish('   ', 1, 0.9)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await job(id)).status).toBe('needs_review');
    expect((await items(id))[0]).toMatchObject({ review_status: 'pending_review', lot_id: null });
    expect(await lotCount()).toBe(0);
  });

  it('one menu dish listed several times becomes one item and one lot with the total quantity (TC-1.23, Maria 2026-12-28)', async () => {
    script(reply([dish('Борщ', 1, 0.9), dish('Плов', 1, 0.8), dish('борщ ', 2, 0.95)]));
    const id = await seedJob();

    await useCase.run(id);

    const rows = await items(id);
    expect(rows.map((r) => [r.position, r.name, r.quantity])).toEqual([
      [1, 'Борщ', 3],
      [2, 'Плов', 1],
    ]);
    expect(await lotCount()).toBe(2);
    const lot = await t.pool.query<{ quantity: number }>('SELECT quantity FROM lots WHERE menu_item_id = $1', [menu['Борщ']]);
    expect(lot.rows.map((r) => r.quantity)).toEqual([3]);
    expect((await job(id)).status).toBe('completed');
  });

  it('a confident and an uncertain line of one dish stay apart: one lot and one item to review', async () => {
    script(reply([dish('Борщ', 2, 0.9), dish('Борщ', 1, 0.4)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await items(id)).map((r) => [r.quantity, r.review_status])).toEqual([
      [2, 'auto_accepted'],
      [1, 'pending_review'],
    ]);
    expect(await lotCount()).toBe(1);
    expect((await job(id)).status).toBe('needs_review');
  });

  it('a 1-kopeck menu price gives a 1-kopeck draft', async () => {
    await t.pool.query('UPDATE menu_items SET base_price_minor = 1 WHERE id = $1', [menu['Борщ']]);
    script(reply([dish('Борщ', 1, 0.9)]));
    const id = await seedJob();

    await useCase.run(id);

    expect((await lots())[0]?.base_price_minor).toBe(1);
  });

  it('a photo taken at 19:30 Kyiv time gets the window photo .. photo + 2 h', async () => {
    const photoAt = new Date('2026-06-15T16:30:00.000Z'); // 19:30 in Europe/Kyiv (UTC+3)
    script(reply([dish('Борщ', 1, 0.9)]));
    const id = await seedJob(photoAt);

    await useCase.run(id);

    const lot = (await lots())[0];
    expect(new Date(lot?.pickup_from ?? '').toISOString()).toBe('2026-06-15T16:30:00.000Z');
    expect(new Date(lot?.pickup_to ?? '').toISOString()).toBe('2026-06-15T18:30:00.000Z');
  });

  it('a photo taken before 19:00 ends the window at 21:00 venue time', async () => {
    script(reply([dish('Борщ', 1, 0.9)]));
    const id = await seedJob(new Date('2026-06-15T07:00:00.000Z')); // 10:00 Kyiv

    await useCase.run(id);

    expect(new Date((await lots())[0]?.pickup_to ?? '').toISOString()).toBe('2026-06-15T18:00:00.000Z'); // 21:00 Kyiv
  });

  it('an empty list -> failed EMPTY_RESULT after 1 Vision call, and the BullMQ job is not retried', async () => {
    script(reply([]));
    const id = await seedJob();

    await expect(useCase.run(id)).rejects.toMatchObject({ name: 'UnrecoverableError' });

    expect(fake.calls).toHaveLength(1);
    const j = await job(id);
    expect(j).toMatchObject({ status: 'failed', error_code: 'EMPTY_RESULT' });
    expect(j.finished_at).not.toBeNull();
    expect(await items(id)).toEqual([]);
  });

  it.each([
    ['not JSON text', 'not json'],
    ['an object instead of an array', { items: [] }],
    ['a missing field', [{ name: 'Борщ', quantity: 1, box: null }]],
    ['quantity 0', [dish('Борщ', 0, 0.9)]],
    ['quantity 1.5', [dish('Борщ', 1.5, 0.9)]],
    ['confidence 1.2', [dish('Борщ', 1, 1.2)]],
    ['an empty name', [dish('', 1, 0.9)]],
    ['a name of 201 characters', [dish('я'.repeat(201), 1, 0.9)]],
    ['a bad box', [{ name: 'Борщ', quantity: 1, confidence: 0.9, box: { x: 2, y: 0, width: 1, height: 1 } }]],
    ['a null item', [null]],
  ])('%s -> failed SCHEMA_INVALID after 1 Vision call', async (_label, raw) => {
    script(reply(raw));
    const id = await seedJob();

    await expect(useCase.run(id)).rejects.toMatchObject({ name: 'UnrecoverableError' });

    expect(fake.calls).toHaveLength(1);
    expect(await job(id)).toMatchObject({ status: 'failed', error_code: 'SCHEMA_INVALID' });
    expect(await lotCount()).toBe(0);
  });

  it('50 items are recorded; 51 are SCHEMA_INVALID', async () => {
    const fifty = Array.from({ length: 50 }, () => dish('Піца', 1, 0.5));
    script(reply(fifty), reply([...fifty, dish('Піца', 1, 0.5)]));
    const ok = await seedJob();
    const tooMany = await seedJob();

    await useCase.run(ok);
    await expect(useCase.run(tooMany)).rejects.toMatchObject({ name: 'UnrecoverableError' });

    expect(await items(ok)).toHaveLength(50);
    expect((await job(ok)).status).toBe('needs_review');
    expect(await job(tooMany)).toMatchObject({ status: 'failed', error_code: 'SCHEMA_INVALID' });
  });

  it('createDraft failing on the 2nd item leaves 0 items and 0 lots; the redelivery completes without duplicates', async () => {
    script(reply([dish('Борщ', 1, 0.9), dish('Плов', 1, 0.9)]), reply([dish('Борщ', 1, 0.9), dish('Плов', 1, 0.9)]));
    const id = await seedJob();
    const original = lotsService.createDraft.bind(lotsService);
    let calls = 0;
    jest.spyOn(lotsService, 'createDraft').mockImplementation((...args) => {
      calls += 1;
      if (calls === 2) return Promise.reject(new Error('disk full'));
      return original(...args);
    });

    await expect(useCase.run(id)).rejects.toThrow('disk full');

    expect(await items(id)).toEqual([]);
    expect(await lotCount()).toBe(0);
    expect((await job(id)).status).toBe('processing');

    await useCase.run(id);

    expect((await job(id)).status).toBe('completed');
    expect((await job(id)).attempts).toBe(2);
    expect(await items(id)).toHaveLength(2);
    expect(await lotCount()).toBe(2);
  });

  it('a menu item deleted before the draft is written -> that item is pending_review, no 500', async () => {
    script(reply([dish('Борщ', 1, 0.9), dish('Плов', 1, 0.9)]));
    const id = await seedJob();
    const original = lotsService.createDraft.bind(lotsService);
    jest.spyOn(lotsService, 'createDraft').mockImplementation(async (client, venue, draft, by) => {
      if (draft.menuItemId === menu['Борщ']) await client.query('DELETE FROM menu_items WHERE id = $1', [menu['Борщ']]);
      return original(client, venue, draft, by);
    });

    await useCase.run(id);

    expect((await job(id)).status).toBe('needs_review');
    expect((await items(id)).map((r) => r.review_status)).toEqual(['pending_review', 'auto_accepted']);
    expect(await lotCount()).toBe(1);
  });

  it.each(['completed', 'needs_review'])('a job already %s is left alone: no Vision call, nothing written', async (state) => {
    const id = await seedJob();
    await t.pool.query('UPDATE recognition_jobs SET status = $2, finished_at = now() WHERE id = $1', [id, state]);

    await useCase.run(id);

    expect(fake.calls).toHaveLength(0);
    expect(await items(id)).toEqual([]);
    expect((await job(id)).attempts).toBe(0);
  });

  it('a failed job is left alone too', async () => {
    const id = await seedJob();
    await t.pool.query("UPDATE recognition_jobs SET status = 'failed', error_code = 'EMPTY_RESULT', finished_at = now() WHERE id = $1", [id]);

    await useCase.run(id);

    expect(fake.calls).toHaveLength(0);
  });

  it('two concurrent runs of one job write exactly N items and N lots', async () => {
    const reply2 = reply([dish('Борщ', 1, 0.9), dish('Плов', 1, 0.9)]);
    script(reply2, reply2);
    const id = await seedJob();

    const settled = await Promise.allSettled([useCase.run(id), useCase.run(id)]);

    expect(settled.every((s) => s.status === 'fulfilled')).toBe(true);
    expect(await items(id)).toHaveLength(2);
    expect(await lotCount()).toBe(2);
    expect((await job(id)).status).toBe('completed');
  });

  it('a draft from a photo can be edited with PATCH and published; a lapsed window answers 400', async () => {
    script(reply([dish('Борщ', 1, 0.9)]), reply([dish('Плов', 1, 0.9)]));
    const fresh = await seedJob();
    await useCase.run(fresh);
    const lot = (await lots())[0] as LotBody;

    await t.http().patch(`/v1/venue/lots/${lot.id}`).set('Authorization', `Bearer ${token}`).send({ version: lot.version, quantity: 4 }).expect(200);
    await t.pool.query("UPDATE lots SET pickup_to = now() + interval '1 hour', pickup_from = now() WHERE id = $1", [lot.id]);
    await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set('Authorization', `Bearer ${token}`).expect(200);

    const old = await seedJob(new Date('2026-06-15T07:00:00.000Z'));
    await useCase.run(old);
    const stale = (await lots()).find((l) => l.menu_item_id === menu['Плов']) as LotBody;
    await t.http().post(`/v1/venue/lots/${stale.id}/publish`).set('Authorization', `Bearer ${token}`).expect(400);
  });

  it('from POST to completed with the fake provider takes under 15 s (SRS-NFR-PERF-04)', async () => {
    script(reply([dish('Борщ', 2, 0.9), dish('Плов', 1, 0.8)]));
    const started = Date.now();
    const accepted = await t
      .http()
      .post(JOBS_URL)
      .set('Authorization', `Bearer ${token}`)
      .attach('image', jpeg, { filename: 'shelf', contentType: 'image/jpeg' })
      .expect(202);
    const jobId = (accepted.body as { job_id: string }).job_id;

    for (;;) {
      const current = await job(jobId);
      if (current.status === 'completed') break;
      if (Date.now() - started > 15_000) throw new Error(`Job is still ${current.status} after 15 s`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(Date.now() - started).toBeLessThan(15_000);
    expect(await lotCount()).toBe(2);
  });
});
