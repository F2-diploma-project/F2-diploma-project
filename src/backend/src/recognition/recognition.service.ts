import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { PG_POOL } from '../database/database.module';
import { IMAGE_STORAGE, RECOGNITION_QUEUE } from './recognition.tokens';
import { type ImageStoragePort, imageKey } from './image-storage.port';
import { sniffImageType } from './image-type';
import type { RecognitionQueue } from './recognition.queue';
import { RecognitionJobRecord, recognitionRepository } from './recognition.repository';

@Injectable()
export class RecognitionService {
  private readonly logger = new Logger('Recognition');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    @Inject(RECOGNITION_QUEUE) private readonly queue: RecognitionQueue,
  ) {}

  /** Order of EF-01C: job id, then the photo, then the job row, then the queue. */
  async createJob(userId: string, venueId: string, photo: Buffer | undefined): Promise<string> {
    if (!photo || photo.length === 0) {
      throw ApiError.validation([{ field: 'image', issue: 'is required' }]);
    }
    const mimeType = sniffImageType(photo);
    if (mimeType === null) throw ApiError.invalidImage();

    const jobId = await recognitionRepository.newJobId(this.pool);
    const key = imageKey(venueId, jobId);
    await this.storage.put(key, photo, mimeType);
    try {
      await recognitionRepository.insertQueued(this.pool, { id: jobId, venueId, createdBy: userId, imageKey: key });
    } catch (error) {
      await this.storage.delete(key).catch(() => undefined);
      throw error;
    }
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
    if (!job) throw ApiError.notFound();
    return job;
  }
}
