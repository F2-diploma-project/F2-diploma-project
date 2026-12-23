import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { validateWorkerEnv } from '../src/config/env';
import { ProcessRecognitionUseCase } from '../src/recognition-worker/process-recognition.use-case';
import { FakeVisionAdapter } from '../src/recognition-worker/vision/fake-vision.adapter';
import { VisionPort, VisionRecognizeInput, VisionRecognizeResult } from '../src/recognition-worker/vision/vision.port';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const dish = (name: string, quantity: number, confidence: number) => ({ name, quantity, confidence, box: null });

interface LotBody {
  menu_item_id: string | null;
  base_price_minor: number;
}

/** TC-12.7-12.9: Snap & Sell drafts use the shared «Не в збиток» price (cost floor, item discount, venue discount). */
describe('Recognition pricing: drafts priced by the shared lot price', () => {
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
  let fake: FakeVisionAdapter;
  const vision: VisionPort = {
    recognize: (input: VisionRecognizeInput): Promise<VisionRecognizeResult> => fake.recognize(input),
  };

  let venueId: string;
  let userId: string;
  let token: string;
  let jpeg: Buffer;
  const menu: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker(vision);
    useCase = worker.context.get(ProcessRecognitionUseCase, { strict: false });
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c08040' } }).jpeg().toBuffer();
  });

  afterAll(async () => {
    await worker.close();
    await t.close();
    s3.destroy();
  });

  async function addMenuItem(
    name: string,
    price: number,
    opts: { cost?: number | null; discount?: number | null } = {},
  ): Promise<void> {
    const category = await t.pool.query<{ id: string }>(
      'INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id',
      [venueId, `Категорія ${name}`],
    );
    const item = await t.pool.query<{ id: string }>(
      `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, cost_price_minor, discount_percent)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [venueId, category.rows[0]?.id, name, price, opts.cost ?? null, opts.discount ?? null],
    );
    menu[name] = item.rows[0]?.id ?? '';
  }

  beforeEach(async () => {
    jest.restoreAllMocks();
    await t.reset();
    venueId = await t.createVenue();
    await t.pool.query('UPDATE venues SET lot_discount_percent = 50, min_markup_percent = 0 WHERE id = $1', [venueId]);
    userId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
  });

  async function runJob(dishes: ReturnType<typeof dish>[]): Promise<Map<string | null, LotBody>> {
    fake = new FakeVisionAdapter([{ raw: dishes }]);
    const id = (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
    const key = `venues/${venueId}/jobs/${id}.jpg`;
    await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: jpeg, ContentType: 'image/jpeg' }));
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status) VALUES ($1, $2, $3, $4, 'queued')`,
      [id, venueId, userId, key],
    );
    await useCase.run(id);
    const res = await t.http().get('/v1/venue/lots?status=draft').set('Authorization', `Bearer ${token}`).expect(200);
    return new Map((res.body as { items: LotBody[] }).items.map((l) => [l.menu_item_id, l]));
  }

  it('TC-12.7: cost 70,00 on a 90,00 item -> draft at 7000, not 4500', async () => {
    await addMenuItem('Котлета', 9000, { cost: 7000 });

    const lots = await runJob([dish('Котлета', 1, 0.9)]);

    expect(lots.get(menu['Котлета'] ?? '')?.base_price_minor).toBe(7000);
  });

  it('TC-12.8: the item discount 20% overrides the venue 50%', async () => {
    await addMenuItem('Борщ', 10000, { discount: 20 });

    const lots = await runJob([dish('Борщ', 1, 0.9)]);

    expect(lots.get(menu['Борщ'] ?? '')?.base_price_minor).toBe(8000);
  });

  it('TC-12.9: no cost and no item discount -> the plain venue discount', async () => {
    await addMenuItem('Плов', 15000);

    const lots = await runJob([dish('Плов', 1, 0.9)]);

    expect(lots.get(menu['Плов'] ?? '')?.base_price_minor).toBe(7500);
  });

  it('the venue settings drive the draft: discount 30% + markup 10% on cost 4000', async () => {
    await t.pool.query('UPDATE venues SET lot_discount_percent = 30, min_markup_percent = 10 WHERE id = $1', [venueId]);
    await addMenuItem('Салат', 10000, { cost: 4000 }); // 70% = 7000 > floor 4400

    const lots = await runJob([dish('Салат', 1, 0.9)]);

    expect(lots.get(menu['Салат'] ?? '')?.base_price_minor).toBe(7000);
  });

  it('a floor above the menu price caps the draft at the menu price', async () => {
    await addMenuItem('Стейк', 5000, { cost: 6000 });

    const lots = await runJob([dish('Стейк', 1, 0.9)]);

    expect(lots.get(menu['Стейк'] ?? '')?.base_price_minor).toBe(5000);
  });
});
