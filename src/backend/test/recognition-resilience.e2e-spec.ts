import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { validateWorkerEnv } from '../src/config/env';
import { FakeVisionAdapter, FakeVisionStep } from '../src/recognition-worker/vision/fake-vision.adapter';
import {
  VisionPort,
  VisionRecognizeInput,
  VisionRecognizeResult,
  VisionTransientError,
} from '../src/recognition-worker/vision/vision.port';
import { RecognitionQueue } from '../src/recognition/recognition.queue';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const LOTS_URL = '/v1/venue/lots';
const FINAL = ['completed', 'failed', 'needs_review'];
const down = (): FakeVisionStep => ({ error: new VisionTransientError('503 Vision is down') });
const inHours = (hours: number): string => new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

interface JobRow {
  status: string;
  error_code: string | null;
  attempts: number;
}

describe('Manual lot creation while the vision provider is down (SRS-NFR-REL-04)', () => {
  const env = validateWorkerEnv(process.env);
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
  let t: TestApp;
  let queue: RecognitionQueue;
  let worker: TestWorker | undefined;
  let fake: FakeVisionAdapter;
  // A provider that fails on every call: more failing steps than the retry budget can spend.
  const vision: VisionPort = {
    recognize: (input: VisionRecognizeInput): Promise<VisionRecognizeResult> => fake.recognize(input),
  };
  let venueId: string;
  let userId: string;
  let token: string;
  let jpeg: Buffer;

  beforeAll(async () => {
    t = await createTestApp();
    queue = new RecognitionQueue(env.REDIS_URL, { backoffDelayMs: 30 });
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c08040' } }).jpeg().toBuffer();
  });

  afterAll(async () => {
    await queue.close();
    await t.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await t.reset();
    await queue.queues.deadLetters.obliterate({ force: true });
    fake = new FakeVisionAdapter(Array.from({ length: 10 }, down));
    venueId = await t.createVenue();
    userId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
  });

  const lotBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    name: 'Круасан з маслом',
    base_price_minor: 4500,
    quantity: 5,
    pickup_from: inHours(1),
    pickup_to: inHours(3),
    allergens: ['gluten', 'milk'],
    ...overrides,
  });

  async function seedAndEnqueue(): Promise<string> {
    const id = (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
    const key = `venues/${venueId}/jobs/${id}.jpg`;
    await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: jpeg, ContentType: 'image/jpeg' }));
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status) VALUES ($1, $2, $3, $4, 'queued')`,
      [id, venueId, userId, key],
    );
    await queue.enqueue(id);
    return id;
  }
  const job = async (id: string): Promise<JobRow> =>
    (await t.pool.query<JobRow>('SELECT status, error_code, attempts FROM recognition_jobs WHERE id = $1', [id])).rows[0] as JobRow;
  async function settled(id: string, timeoutMs = 15_000): Promise<JobRow> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const row = await job(id);
      if (FINAL.includes(row.status)) return row;
      if (Date.now() > until) throw new Error(`Job did not settle: ${row.status}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const dlq = async (): Promise<string[]> =>
    (await queue.queues.deadLetters.getJobs(['waiting', 'delayed', 'completed', 'failed', 'active'])).map((j) => j.data.jobId);

  it('creates a draft lot by hand with no vision call, while a photo job ends RETRIES_EXHAUSTED and in the dead-letter queue', async () => {
    worker = await createTestWorker(vision);
    const id = await seedAndEnqueue();

    const response = await t.http().post(LOTS_URL).set('Authorization', `Bearer ${token}`).send(lotBody()).expect(201);
    expect(response.body).toMatchObject({ status: 'draft', name: 'Круасан з маслом', quantity: 5 });

    expect(await settled(id)).toMatchObject({ status: 'failed', error_code: 'RETRIES_EXHAUSTED', attempts: 4 });
    expect(fake.calls).toHaveLength(4);
    expect(await dlq()).toEqual([id]);

    const lots = await t.pool.query<{ status: string }>('SELECT status FROM lots');
    expect(lots.rows).toEqual([{ status: 'draft' }]);
  });

  it('a manual lot alone makes no vision call at all', async () => {
    worker = await createTestWorker(vision);
    await t.http().post(LOTS_URL).set('Authorization', `Bearer ${token}`).send(lotBody()).expect(201);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fake.calls).toHaveLength(0);
  });

  it('answers 401 without a token', async () => {
    await t.http().post(LOTS_URL).send(lotBody()).expect(401);
  });

  it('answers 400 VALIDATION_ERROR for invalid data', async () => {
    const response = await t
      .http()
      .post(LOTS_URL)
      .set('Authorization', `Bearer ${token}`)
      .send(lotBody({ quantity: 0 }))
      .expect(400);
    expect((response.body as { code: string }).code).toBe('VALIDATION_ERROR');
  });
});
