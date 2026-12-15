import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { validateWorkerEnv } from '../src/config/env';
import { dayKey } from '../src/recognition-worker/daily-budget';
import { FakeVisionAdapter, FakeVisionStep } from '../src/recognition-worker/vision/fake-vision.adapter';
import {
  VisionDailyQuotaError,
  VisionPort,
  VisionRecognizeInput,
  VisionRecognizeResult,
  VisionRejectedError,
  VisionTransientError,
} from '../src/recognition-worker/vision/vision.port';
import { RecognitionQueue } from '../src/recognition/recognition.queue';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';
import type { RecognitionWorkerOptions } from '../src/recognition-worker/retry.policy';

const JOBS_URL = '/v1/venue/recognition-jobs';
const FINAL = ['completed', 'failed', 'needs_review'];
const dish = (name: string, quantity: number, confidence: number) => ({ name, quantity, confidence, box: null });
const ok: FakeVisionStep = { raw: [dish('Борщ', 1, 0.9)], usage: { promptTokens: 120, candidatesTokens: 30 } };
const timeout = (): FakeVisionStep => ({ error: new VisionTransientError('timeout') });

interface JobRow {
  status: string;
  error_code: string | null;
  attempts: number;
}

describe('Recognition retries, daily Gemini budget and dead-letter queue', () => {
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
  const vision: VisionPort = {
    recognize: (input: VisionRecognizeInput): Promise<VisionRecognizeResult> => fake.recognize(input),
  };
  let venueId: string;
  let userId: string;
  let token: string;
  let jpeg: Buffer;

  const script = (...steps: FakeVisionStep[]): void => {
    fake = new FakeVisionAdapter(steps);
  };
  const startWorker = async (options?: RecognitionWorkerOptions): Promise<void> => {
    worker = await createTestWorker(vision, options);
  };
  const setCounter = async (value: number): Promise<void> => {
    await t.redis.set(dayKey(new Date()), String(value));
  };
  const counter = async (): Promise<number> => Number((await t.redis.get(dayKey(new Date()))) ?? 0);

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
    jest.restoreAllMocks();
    await t.reset();
    await queue.queues.deadLetters.obliterate({ force: true });
    script();
    venueId = await t.createVenue();
    userId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    const category = await t.pool.query<{ id: string }>(
      'INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id',
      [venueId, 'Супи'],
    );
    await t.pool.query('INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, $3, $4)', [
      venueId,
      category.rows[0]?.id,
      'Борщ',
      12000,
    ]);
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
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

  it('two timeouts, then success -> completed, 3 calls, counter +3', async () => {
    script(timeout(), timeout(), ok);
    await startWorker();
    const id = await seedAndEnqueue();
    expect(await settled(id)).toMatchObject({ status: 'completed', attempts: 3 });
    expect(fake.calls).toHaveLength(3);
    expect(await counter()).toBe(3);
    expect(await dlq()).toEqual([]);
  });

  it('always 5xx -> 4 calls, RETRIES_EXHAUSTED and exactly one dead-letter entry', async () => {
    script(timeout(), timeout(), timeout(), timeout(), ok);
    await startWorker();
    const id = await seedAndEnqueue();
    expect(await settled(id)).toMatchObject({ status: 'failed', error_code: 'RETRIES_EXHAUSTED', attempts: 4 });
    expect(fake.calls).toHaveLength(4);
    expect(await dlq()).toEqual([id]);
  });

  it('a network error and a per-minute 429 are retried', async () => {
    script(
      { error: new VisionTransientError('ECONNRESET') },
      { error: new VisionTransientError('429 PerMinute') },
      ok,
    );
    await startWorker();
    const id = await seedAndEnqueue();
    expect(await settled(id)).toMatchObject({ status: 'completed', attempts: 3 });
  });

  it('a per-day 429 -> one call, DAILY_LIMIT_REACHED, no retry, nothing in the dead-letter queue', async () => {
    script({ error: new VisionDailyQuotaError() }, ok);
    await startWorker();
    const id = await seedAndEnqueue();
    expect(await settled(id)).toMatchObject({ status: 'failed', error_code: 'DAILY_LIMIT_REACHED', attempts: 1 });
    expect(fake.calls).toHaveLength(1);
    expect(await dlq()).toEqual([]);
  });

  it('a rejected request -> one call, VISION_REJECTED, no retry', async () => {
    script({ error: new VisionRejectedError() }, ok);
    await startWorker();
    const id = await seedAndEnqueue();
    expect(await settled(id)).toMatchObject({ status: 'failed', error_code: 'VISION_REJECTED', attempts: 1 });
    expect(fake.calls).toHaveLength(1);
  });

  describe('daily budget', () => {
    it('counter 398 and 3 jobs -> 2 calls, the third job is DAILY_LIMIT_REACHED', async () => {
      script(ok, ok, ok);
      await setCounter(398);
      await startWorker();
      const ids = [await seedAndEnqueue(), await seedAndEnqueue(), await seedAndEnqueue()];
      const rows = await Promise.all(ids.map((id) => settled(id)));
      expect(rows.filter((r) => r.status === 'completed')).toHaveLength(2);
      expect(rows.filter((r) => r.error_code === 'DAILY_LIMIT_REACHED')).toHaveLength(1);
      expect(fake.calls).toHaveLength(2);
    });

    it('counter 399 and a timeout -> the retry gets DAILY_LIMIT_REACHED', async () => {
      script(timeout(), ok);
      await setCounter(399);
      await startWorker();
      const id = await seedAndEnqueue();
      expect(await settled(id)).toMatchObject({ status: 'failed', error_code: 'DAILY_LIMIT_REACHED', attempts: 2 });
      expect(fake.calls).toHaveLength(1);
    });

    it('counter 399 and 2 parallel jobs -> exactly 1 call', async () => {
      script({ ...ok, delayMs: 100 }, ok);
      await setCounter(399);
      await startWorker();
      const ids = [await seedAndEnqueue(), await seedAndEnqueue()];
      const rows = await Promise.all(ids.map((id) => settled(id)));
      expect(rows.map((r) => r.status).sort()).toEqual(['completed', 'failed']);
      expect(fake.calls).toHaveLength(1);
    });

    it('limit spent -> POST still answers 202 and the job ends DAILY_LIMIT_REACHED with no calls', async () => {
      script(ok);
      await setCounter(400);
      await startWorker();
      const response = await t
        .http()
        .post(JOBS_URL)
        .set('Authorization', `Bearer ${token}`)
        .attach('image', jpeg, { filename: 'shelf', contentType: 'image/jpeg' })
        .expect(202);
      expect(response.status).toBe(202);
      const id = (await t.pool.query<{ id: string }>('SELECT id FROM recognition_jobs')).rows[0]?.id ?? '';
      expect(await settled(id)).toMatchObject({ status: 'failed', error_code: 'DAILY_LIMIT_REACHED' });
      expect(fake.calls).toHaveLength(0);
    });
  });

  it('logs one vision.call event with tokens, duration and job_id, and never the key or the photo', async () => {
    const previousKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'SECRET-KEY-123';
    const lines: string[] = [];
    const record = (message: unknown): void => {
      lines.push(typeof message === 'string' ? message : JSON.stringify(message));
    };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(record);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(record);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(record);
    try {
      script(timeout(), ok);
      await startWorker();
      const id = await seedAndEnqueue();
      await settled(id);
      const calls = lines.map((l) => l).filter((l) => l.includes('vision.call'));
      expect(calls).toHaveLength(2);
      const events = calls.map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(events[1]).toMatchObject({ event: 'vision.call', job_id: id, prompt_tokens: 120, candidates_tokens: 30 });
      expect(typeof events[1]?.duration_ms).toBe('number');
      const all = lines.join('\n');
      expect(all).not.toContain('SECRET-KEY-123');
      expect(all).not.toContain(jpeg.toString('base64'));
    } finally {
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
  });

  it('a limiter of 2 jobs per 2 s makes the third job wait', async () => {
    script(ok, ok, ok);
    await startWorker({ concurrency: 2, limiter: { max: 2, duration: 2000 } });
    const started = Date.now();
    const ids = [await seedAndEnqueue(), await seedAndEnqueue(), await seedAndEnqueue()];
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(fake.calls).toHaveLength(2);
    await Promise.all(ids.map((id) => settled(id)));
    expect(fake.calls).toHaveLength(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1800);
  });
});
