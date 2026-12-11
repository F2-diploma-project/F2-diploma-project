import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { RedisThrottlerStorage } from '../throttling/redis-throttler.storage';
import { PG_POOL } from '../database/database.module';
import { IMAGE_STORAGE, RECOGNITION_QUEUE } from './recognition.tokens';
import { type ImageStoragePort, imageKey } from './image-storage.port';
import { detectImageType } from './image-signature';
import type { RecognitionQueue } from './recognition.queue';
import { RecognitionJobRecord, recognitionRepository } from './recognition.repository';

/** FR-13b: 10 photos a minute per employee; only accepted uploads count. */
const PHOTOS_LIMIT = 10;
const PHOTOS_WINDOW_MS = 60_000;

const photosKey = (userId: string): string => `snap:u:${userId}`;

@Injectable()
export class RecognitionService {
  private readonly logger = new Logger('Recognition');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    @Inject(RECOGNITION_QUEUE) private readonly queue: RecognitionQueue,
    private readonly limiter: RedisThrottlerStorage,
  ) {}

  /** Order of EF-01C: job id, then the photo, then the job row, then the queue. */
  async createJob(userId: string, venueId: string, photo: Buffer | undefined): Promise<string> {
    const used = await this.limiter.peek(photosKey(userId));
    if (used.totalHits >= PHOTOS_LIMIT) {
      this.logger.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: `snap:u:${userId}` }));
      throw ApiError.rateLimited(used.timeToExpire);
    }
    const mimeType = photo ? detectImageType(photo) : null;
    if (!photo || mimeType === null) throw ApiError.invalidImage();

    const jobId = await recognitionRepository.newJobId(this.pool);
    const key = imageKey(venueId, jobId);
    try {
      await this.storage.put(key, photo, mimeType);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'recognition.storage_failed', job_id: jobId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
    try {
      await recognitionRepository.insertQueued(this.pool, { id: jobId, venueId, createdBy: userId, imageKey: key });
    } catch (error) {
      // The stored photo, if the delete fails too, is removed by the bucket's expiry rule.
      await this.storage.delete(key).catch(() => undefined);
      this.logger.error(JSON.stringify({ event: 'recognition.insert_failed', job_id: jobId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
    await this.limiter.increment(photosKey(userId), PHOTOS_WINDOW_MS, PHOTOS_LIMIT);
    try {
      await this.queue.enqueue(jobId);
    } catch (error) {
      // The job stays 'queued'; maintenance re-queues stale queued jobs by enqueued_at.
      this.logger.error(JSON.stringify({ event: 'recognition.enqueue_failed', job_id: jobId, error: describeError(error) }));
      throw ApiError.serviceUnavailable();
    }
    this.logger.log(JSON.stringify({ event: 'recognition.job_queued', job_id: jobId, user_id: userId }));
    return jobId;
  }

  async getJob(venueId: string, jobId: string): Promise<RecognitionJobRecord> {
    const job = await recognitionRepository.findInVenue(this.pool, venueId, jobId);
    if (!job) {
      this.logger.warn(JSON.stringify({ event: 'recognition.job_not_found', job_id: jobId }));
      throw ApiError.notFound();
    }
    return job;
  }
}
