import { GetBucketLifecycleConfigurationCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { validateWorkerEnv } from '../src/config/env';
import { imageKey } from '../src/recognition/image-storage.port';
import { RecognitionQueue } from '../src/recognition/recognition.queue';
import { recognitionRepository } from '../src/recognition/recognition.repository';
import { S3ImageStorage } from '../src/recognition/s3-image-storage';
import { createTestApp, TestApp } from './support/test-app';

describe('Recognition infrastructure (MinIO, queue, repository)', () => {
  const env = validateWorkerEnv(process.env);
  const storage = new S3ImageStorage(env);
  let queue: RecognitionQueue;
  let ctx: TestApp;
  let pool: Pool;

  beforeAll(async () => {
    ctx = await createTestApp();
    pool = ctx.pool;
    queue = new RecognitionQueue(env.REDIS_URL);
  });

  afterAll(async () => {
    await queue.close();
    storage.destroy();
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    await pool.query('TRUNCATE recognition_jobs CASCADE');
    await queue.queues.main.obliterate({ force: true });
  });

  describe('image storage', () => {
    it('returns the same bytes it stored', async () => {
      const key = imageKey(randomUUID(), randomUUID());
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x10, 0x20, 0xff, 0xd9]);
      await storage.put(key, bytes, 'image/jpeg');
      const read = await storage.get(key);
      expect(read?.equals(bytes)).toBe(true);
      await storage.delete(key);
    });

    it('returns null after delete and for a key that never existed', async () => {
      const key = imageKey(randomUUID(), randomUUID());
      await storage.put(key, Buffer.from('x'), 'image/jpeg');
      await storage.delete(key);
      expect(await storage.get(key)).toBeNull();
      expect(await storage.get(imageKey(randomUUID(), randomUUID()))).toBeNull();
    });

    it('does not throw when deleting a missing file', async () => {
      await expect(storage.delete(imageKey(randomUUID(), randomUUID()))).resolves.toBeUndefined();
    });

    it('builds keys only from UUIDs', () => {
      const venue = randomUUID();
      const job = randomUUID();
      expect(imageKey(venue, job)).toBe(`venues/${venue}/jobs/${job}.jpg`);
      expect(() => imageKey('../etc', job)).toThrow();
      expect(() => imageKey(venue, `${job}/../x`)).toThrow();
    });

    it('keeps a one-day expiry rule for the venues/ prefix, and ensureBucket can run twice', async () => {
      await storage.ensureBucket();
      const client = new S3Client({
        endpoint: env.S3_ENDPOINT,
        region: env.S3_REGION,
        forcePathStyle: true,
        credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
      });
      try {
        const lifecycle = await client.send(new GetBucketLifecycleConfigurationCommand({ Bucket: env.S3_BUCKET }));
        const rules = lifecycle.Rules ?? [];
        expect(rules).toHaveLength(1);
        expect(rules[0]?.Status).toBe('Enabled');
        expect(rules[0]?.Expiration?.Days).toBe(1);
        expect(rules[0]?.Filter?.Prefix).toBe('venues/');
      } finally {
        client.destroy();
      }
    });
  });

  describe('repository', () => {
    async function seedJob(): Promise<{ venueId: string; jobId: string; userId: string }> {
      const venueId = await ctx.createVenue();
      const userId = await ctx.createStaff({ venueId, login: `cashier-${randomUUID().slice(0, 8)}`, role: 'cashier' });
      const jobId = await recognitionRepository.newJobId(pool);
      await recognitionRepository.insertQueued(pool, {
        id: jobId,
        venueId,
        createdBy: userId,
        imageKey: imageKey(venueId, jobId),
      });
      return { venueId, jobId, userId };
    }

    it('generates time-ordered job ids', async () => {
      const first = await recognitionRepository.newJobId(pool);
      const second = await recognitionRepository.newJobId(pool);
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(second > first).toBe(true);
    });

    it('finds a queued job in its own venue and returns null for another venue', async () => {
      const { venueId, jobId } = await seedJob();
      const found = await recognitionRepository.findInVenue(pool, venueId, jobId);
      expect(found).toMatchObject({ id: jobId, venueId, status: 'queued', attempts: 0, errorCode: null, items: [] });

      const otherVenue = await ctx.createVenue({ name: 'Інший заклад' });
      expect(await recognitionRepository.findInVenue(pool, otherVenue, jobId)).toBeNull();
      expect(await recognitionRepository.findInVenue(pool, venueId, randomUUID())).toBeNull();
    });

    it('returns items ordered by position with confidence as a number', async () => {
      const { venueId, jobId } = await seedJob();
      await pool.query(
        `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, box)
         VALUES ($1, $2, 2, 'Круасан', 3, 0.5, 'pending_review', NULL),
                ($1, $2, 1, 'Борщ', 1, 0.925, 'auto_accepted', '{"x":0.1,"y":0.2,"width":0.3,"height":0.4}')`,
        [jobId, venueId],
      );
      const found = await recognitionRepository.findById(pool, jobId);
      expect(found?.items.map((item) => item.name)).toEqual(['Борщ', 'Круасан']);
      expect(found?.items[0]?.confidence).toBe(0.925);
      expect(typeof found?.items[1]?.confidence).toBe('number');
      expect(found?.items[0]?.box).toEqual({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
      expect(found?.items[1]?.box).toBeNull();
    });

    it('markProcessing never pushes attempts past the limit of 4 (a re-queued stuck job)', async () => {
      const { jobId } = await seedJob();
      await pool.query(`UPDATE recognition_jobs SET status = 'processing', attempts = 4 WHERE id = $1`, [jobId]);
      await recognitionRepository.markProcessing(pool, jobId);
      const row = await pool.query<{ attempts: number }>('SELECT attempts FROM recognition_jobs WHERE id = $1', [jobId]);
      expect(row.rows[0]?.attempts).toBe(4);
    });

    it('findById returns null for an unknown job', async () => {
      expect(await recognitionRepository.findById(pool, randomUUID())).toBeNull();
    });
  });

  describe('queue producer', () => {
    it('keeps one task when the same job id is enqueued twice', async () => {
      const jobId = randomUUID();
      await queue.enqueue(jobId);
      await queue.enqueue(jobId);
      const counts = await queue.queues.main.getJobCounts('waiting', 'active', 'delayed');
      expect(counts.waiting).toBe(1);
      const job = await queue.queues.main.getJob(jobId);
      expect(job?.data).toEqual({ jobId });
    });

    it('carries the venue id in the message for the worker tenant check', async () => {
      const jobId = randomUUID();
      const venueId = randomUUID();
      await queue.enqueue(jobId, venueId);
      const job = await queue.queues.main.getJob(jobId);
      expect(job?.data).toEqual({ jobId, venueId });
    });

    it('has a separate dead-letter queue', () => {
      expect(queue.queues.main.name).toBe('recognition');
      expect(queue.queues.deadLetters.name).toBe('recognition-dlq');
    });

    it('fails fast instead of waiting when Redis is unreachable', async () => {
      const broken = new RecognitionQueue('redis://127.0.0.1:1');
      try {
        await expect(broken.enqueue(randomUUID())).rejects.toBeDefined();
      } finally {
        await broken.close();
      }
    });
  });
});
