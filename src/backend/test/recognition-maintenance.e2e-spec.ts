import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { validateWorkerEnv } from '../src/config/env';
import { PG_POOL } from '../src/database/database.module';
import { MAINTENANCE_QUEUE_NAME, MaintenanceUseCase } from '../src/recognition-worker/maintenance.use-case';
import { FakeVisionAdapter } from '../src/recognition-worker/vision/fake-vision.adapter';
import { RecognitionQueue } from '../src/recognition/recognition.queue';
import { S3ImageStorage } from '../src/recognition/s3-image-storage';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const dish = (name: string, quantity: number, confidence: number) => ({
  name,
  quantity,
  confidence,
  box: null,
});

interface JobRow {
  status: string;
  error_code: string | null;
  attempts: number;
  image_deleted_at: Date | null;
  enqueued_at: Date;
}

interface Seed {
  status?: string;
  errorCode?: string;
  attempts?: number;
  enqueuedAgoMs?: number;
  updatedAgoMs?: number;
  createdAgoMs?: number;
  withFile?: boolean;
}

describe('Recognition maintenance: lost jobs, stuck jobs and old photos', () => {
  const env = validateWorkerEnv(process.env);
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  });
  const storage = new S3ImageStorage(env);
  let t: TestApp;
  let queue: RecognitionQueue;
  let now: Date;
  let maintenance: MaintenanceUseCase;
  let venueId: string;
  let userId: string;
  let jpeg: Buffer;
  let worker: TestWorker | undefined;

  beforeAll(async () => {
    t = await createTestApp();
    queue = new RecognitionQueue(env.REDIS_URL);
    jpeg = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#c08040' },
    })
      .jpeg()
      .toBuffer();
  });

  afterAll(async () => {
    await queue.close();
    storage.destroy();
    await t.close();
    s3.destroy();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await t.reset();
    now = new Date();
    maintenance = new MaintenanceUseCase(t.app.get(PG_POOL), storage, queue, () => now);
    venueId = await t.createVenue();
    userId = await t.createStaff({
      venueId,
      login: 'cashier.olena',
      role: 'cashier',
    });
    const category = await t.pool.query<{ id: string }>(
      'INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id',
      [venueId, 'Супи'],
    );
    await t.pool.query(
      'INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, $3, $4)',
      [venueId, category.rows[0]?.id, 'Борщ', 12000],
    );
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
  });

  const ago = (ms: number): Date => new Date(now.getTime() - ms);

  async function seed(options: Seed = {}): Promise<string> {
    const status = options.status ?? 'queued';
    const id = (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
    const key = `venues/${venueId}/jobs/${id}.jpg`;
    if (options.withFile !== false) {
      await s3.send(
        new PutObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: key,
          Body: jpeg,
          ContentType: 'image/jpeg',
        }),
      );
    }
    const final = ['completed', 'failed', 'needs_review'].includes(status);
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status, error_code, attempts, created_at, enqueued_at, updated_at, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        venueId,
        userId,
        key,
        status,
        status === 'failed' ? (options.errorCode ?? 'VISION_REJECTED') : null,
        options.attempts ?? 0,
        ago(options.createdAgoMs ?? options.enqueuedAgoMs ?? 0),
        ago(options.enqueuedAgoMs ?? 0),
        ago(options.updatedAgoMs ?? options.enqueuedAgoMs ?? 0),
        final ? ago(0) : null,
      ],
    );
    return id;
  }
  const row = async (id: string): Promise<JobRow> =>
    (
      await t.pool.query<JobRow>(
        'SELECT status, error_code, attempts, image_deleted_at, enqueued_at FROM recognition_jobs WHERE id = $1',
        [id],
      )
    ).rows[0] as JobRow;
  const fileExists = async (id: string): Promise<boolean> => {
    try {
      await s3.send(
        new HeadObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: `venues/${venueId}/jobs/${id}.jpg`,
        }),
      );
      return true;
    } catch {
      return false;
    }
  };
  const waiting = async (): Promise<string[]> =>
    (await queue.queues.main.getJobs(['waiting', 'delayed', 'active', 'prioritized'])).map((j) => j.data.jobId);
  const dlq = async (): Promise<string[]> =>
    (await queue.queues.deadLetters.getJobs(['waiting', 'delayed', 'completed', 'failed', 'active'])).map(
      (j) => j.data.jobId,
    );

  describe('lost queued jobs', () => {
    it('queued for 6 minutes and not in the queue -> put back with its venue id', async () => {
      const id = await seed({ enqueuedAgoMs: 6 * MIN });
      const report = await maintenance.run();
      expect(report.requeued).toBe(1);
      const jobs = await queue.queues.main.getJobs(['waiting']);
      expect(jobs.map((j) => j.data)).toEqual([{ jobId: id, venueId }]);
      expect((await row(id)).enqueued_at.getTime()).toBe(now.getTime());
    });

    it('4:59 and exactly 5:00 are left alone', async () => {
      const young = await seed({ enqueuedAgoMs: 5 * MIN - 1000 });
      const edge = await seed({ enqueuedAgoMs: 5 * MIN });
      const report = await maintenance.run();
      expect(report.requeued).toBe(0);
      expect(await waiting()).toEqual([]);
      expect((await row(young)).status).toBe('queued');
      expect((await row(edge)).enqueued_at.getTime()).toBe(ago(5 * MIN).getTime());
    });

    it('a job that is already in the queue is not added again', async () => {
      const id = await seed({ enqueuedAgoMs: 10 * MIN });
      await queue.enqueue(id, venueId);
      const report = await maintenance.run();
      expect(report.requeued).toBe(0);
      expect(await waiting()).toEqual([id]);
    });

    it('two runs at once leave exactly one message', async () => {
      const id = await seed({ enqueuedAgoMs: 10 * MIN });
      await Promise.all([maintenance.run(), maintenance.run()]);
      expect(await waiting()).toEqual([id]);
    });

    it('a finished BullMQ record of the same id does not block the re-queue', async () => {
      const id = await seed({ enqueuedAgoMs: 10 * MIN });
      await queue.queues.main.add('recognize', { jobId: id, venueId }, { jobId: id });
      const stale = await queue.queues.main.getJob(id);
      await stale?.moveToFailed(new Error('lost'), 'no-token', false).catch(() => undefined);
      await maintenance.run();
      expect(await waiting()).toEqual([id]);
    });

    it('a lost job goes through the worker to completed (TC-1.13)', async () => {
      const id = await seed({ enqueuedAgoMs: 6 * MIN });
      const fake = new FakeVisionAdapter([
        {
          raw: [dish('Борщ', 1, 0.9)],
          usage: { promptTokens: 1, candidatesTokens: 1 },
        },
      ]);
      worker = await createTestWorker({
        recognize: (input) => fake.recognize(input),
      });
      await worker.context.get(MaintenanceUseCase).run();
      const until = Date.now() + 15_000;
      let current = await row(id);
      while (current.status !== 'completed' && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        current = await row(id);
      }
      expect(current.status).toBe('completed');
    });
  });

  describe('stuck processing jobs', () => {
    it('older than 5 minutes, no live BullMQ job, attempts 2 -> back to queued and in the queue', async () => {
      const id = await seed({
        status: 'processing',
        attempts: 2,
        updatedAgoMs: 6 * MIN,
      });
      const report = await maintenance.run();
      expect(report.stuckRequeued).toBe(1);
      expect(await row(id)).toMatchObject({ status: 'queued', attempts: 2 });
      expect(await waiting()).toEqual([id]);
    });

    it('attempts 4 -> failed with RETRIES_EXHAUSTED and one dead-letter entry', async () => {
      const id = await seed({
        status: 'processing',
        attempts: 4,
        updatedAgoMs: 6 * MIN,
      });
      const report = await maintenance.run();
      expect(report.stuckFailed).toBe(1);
      expect(await row(id)).toMatchObject({
        status: 'failed',
        error_code: 'RETRIES_EXHAUSTED',
      });
      expect(await dlq()).toEqual([id]);
      expect(await waiting()).toEqual([]);
    });

    it('younger than 5 minutes, or with a live BullMQ job, is left alone', async () => {
      const young = await seed({
        status: 'processing',
        attempts: 1,
        updatedAgoMs: 4 * MIN,
      });
      const live = await seed({
        status: 'processing',
        attempts: 1,
        updatedAgoMs: 9 * MIN,
      });
      await queue.enqueue(live, venueId);
      const report = await maintenance.run();
      expect(report.stuckRequeued + report.stuckFailed).toBe(0);
      expect((await row(young)).status).toBe('processing');
      expect((await row(live)).status).toBe('processing');
    });
  });

  describe('photos', () => {
    it('photos of completed, needs_review and failed jobs are deleted; a queued one stays', async () => {
      const done = await seed({ status: 'completed' });
      const review = await seed({ status: 'needs_review' });
      const failed = await seed({ status: 'failed' });
      const open = await seed({ status: 'queued' });
      const report = await maintenance.run();
      expect(report.imagesDeleted).toBe(3);
      for (const id of [done, review, failed]) {
        expect(await fileExists(id)).toBe(false);
        expect((await row(id)).image_deleted_at?.getTime()).toBe(now.getTime());
      }
      expect(await fileExists(open)).toBe(true);
      expect((await row(open)).image_deleted_at).toBeNull();
    });

    it('a photo is deleted once: the second run changes nothing', async () => {
      await seed({ status: 'completed' });
      await maintenance.run();
      expect((await maintenance.run()).imagesDeleted).toBe(0);
    });

    it('31 days -> deleted, 29 days -> kept, exactly 30 days -> deleted (any status)', async () => {
      const old = await seed({
        status: 'queued',
        createdAgoMs: 31 * DAY,
        enqueuedAgoMs: 0,
      });
      const exact = await seed({
        status: 'queued',
        createdAgoMs: 30 * DAY,
        enqueuedAgoMs: 0,
      });
      const young = await seed({
        status: 'queued',
        createdAgoMs: 29 * DAY,
        enqueuedAgoMs: 0,
      });
      await maintenance.run();
      expect(await fileExists(old)).toBe(false);
      expect(await fileExists(exact)).toBe(false);
      expect(await fileExists(young)).toBe(true);
      expect((await row(young)).image_deleted_at).toBeNull();
    });

    it('a missing file does not break the run', async () => {
      const gone = await seed({ status: 'completed', withFile: false });
      const other = await seed({ status: 'completed' });
      await expect(maintenance.run()).resolves.toMatchObject({
        imagesDeleted: 2,
      });
      expect((await row(gone)).image_deleted_at).not.toBeNull();
      expect(await fileExists(other)).toBe(false);
    });

    it('review of an item still works after the photo is gone', async () => {
      const id = await seed({ status: 'needs_review' });
      await t.pool.query(
        `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status)
         VALUES ($1, $2, 1, 'Невідома страва', 1, 0.4, 'pending_review') RETURNING id`,
        [id, venueId],
      );
      const itemId =
        (await t.pool.query<{ id: string }>('SELECT id FROM recognition_items WHERE job_id = $1', [id])).rows[0]?.id ??
        '';
      await maintenance.run();
      expect(await fileExists(id)).toBe(false);
      const token = (await t.login('cashier.olena')).access_token;
      await t
        .http()
        .post(`/v1/venue/recognition-jobs/${id}/items/${itemId}/review`)
        .set('Authorization', `Bearer ${token}`)
        .send({ decision: 'reject' })
        .expect(200);
    });
  });

  describe('failures', () => {
    it('Redis unavailable -> the run fails with no changes; the next run succeeds', async () => {
      const id = await seed({ enqueuedAgoMs: 6 * MIN });
      const broken = new RecognitionQueue('redis://127.0.0.1:1');
      const failing = new MaintenanceUseCase(t.app.get(PG_POOL), storage, broken, () => now);
      await expect(failing.run()).rejects.toThrow();
      await broken.close();
      expect((await row(id)).enqueued_at.getTime()).toBe(ago(6 * MIN).getTime());
      await expect(maintenance.run()).resolves.toMatchObject({ requeued: 1 });
      expect(await waiting()).toEqual([id]);
    });

    it('storage unavailable -> the run fails with no changes; the next run succeeds', async () => {
      const id = await seed({ status: 'completed' });
      const broken = new S3ImageStorage({
        ...env,
        S3_ENDPOINT: 'http://127.0.0.1:1',
      });
      const failing = new MaintenanceUseCase(t.app.get(PG_POOL), broken, queue, () => now);
      await expect(failing.run()).rejects.toThrow();
      broken.destroy();
      expect((await row(id)).image_deleted_at).toBeNull();
      expect(await fileExists(id)).toBe(true);
      await expect(maintenance.run()).resolves.toMatchObject({
        imagesDeleted: 1,
      });
    });
  });

  describe('schedule and log', () => {
    it('registers one repeating job every 60 seconds', async () => {
      worker = await createTestWorker({
        recognize: () => Promise.reject(new Error('not used')),
      });
      const connection = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: null,
      });
      const scheduled = new Queue(MAINTENANCE_QUEUE_NAME, { connection });
      try {
        const schedulers = await scheduled.getJobSchedulers();
        expect(schedulers).toHaveLength(1);
        expect(schedulers[0]?.every).toBe(60_000);
      } finally {
        await scheduled.close();
        connection.disconnect();
      }
    });

    it('logs recognition.maintenance with counters', async () => {
      await seed({ status: 'completed' });
      const lines: string[] = [];
      jest.spyOn(maintenance['logger'], 'log').mockImplementation((message: unknown) => {
        lines.push(String(message));
      });
      await maintenance.run();
      const entry = JSON.parse(lines.find((line) => line.includes('recognition.maintenance')) ?? '{}') as Record<
        string,
        unknown
      >;
      expect(entry).toMatchObject({
        event: 'recognition.maintenance',
        images_deleted: 1,
        requeued: 0,
      });
    });
  });
});
