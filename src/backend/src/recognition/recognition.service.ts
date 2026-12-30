import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { RedisThrottlerStorage } from '../throttling/redis-throttler.storage';
import { catalogRepository } from '../catalog/catalog.repository';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { lotPrice } from '../lots/domain/lot-price';
import { pickupWindow } from './domain/draft-defaults';
import type { DraftLotWriter } from './draft-lot-writer.port';
import { type BundleSuggestion, suggestBundle } from './domain/bundle-suggester';
import type { ReviewRequest } from './recognition.dto';
import { DRAFT_LOT_WRITER, RECOGNITION_QUEUE } from './recognition.tokens';
import { IMAGE_STORAGE } from '../storage/storage.tokens';
import { type ImageStoragePort, imageKey } from '../storage/image-storage.port';
import { detectImageType } from '../storage/image-signature';
import type { RecognitionQueue } from './recognition.queue';
import { RecognitionItemRecord, RecognitionJobRecord, recognitionRepository } from './recognition.repository';

/** The job as read by GET: the stored record plus the set computed on the fly (never stored). */
export type RecognitionJobView = RecognitionJobRecord & { bundleSuggestion: BundleSuggestion | null };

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
    @Inject(DRAFT_LOT_WRITER) private readonly lots: DraftLotWriter,
  ) {}

  /** Order of EF-01C: job id, then the photo, then the job row, then the queue. */
  async createJob(userId: string, venueId: string, photo: Buffer | undefined): Promise<string> {
    const mimeType = photo ? detectImageType(photo) : null;
    if (!photo || mimeType === null) throw ApiError.invalidImage();
    // The photo is counted before any work (atomic INCR), so parallel uploads cannot all pass the limit;
    // a refused or failed upload gives its place back.
    const limitKey = photosKey(userId);
    const used = await this.limiter.increment(limitKey, PHOTOS_WINDOW_MS, PHOTOS_LIMIT);
    if (used.isBlocked) {
      await this.limiter.decrement(limitKey);
      this.logger.warn(JSON.stringify({ event: 'rate_limit.exceeded', tracker: `snap:u:${userId}` }));
      throw ApiError.rateLimited(used.timeToExpire);
    }

    const jobId = await recognitionRepository.newJobId(this.pool);
    const key = imageKey(venueId, jobId);
    try {
      await this.storage.put(key, photo, mimeType);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'recognition.storage_failed', job_id: jobId, error: describeError(error) }));
      await this.limiter.decrement(limitKey);
      throw ApiError.serviceUnavailable();
    }
    try {
      await recognitionRepository.insertQueued(this.pool, { id: jobId, venueId, createdBy: userId, imageKey: key });
    } catch (error) {
      // The stored photo, if the delete fails too, is removed by the bucket's expiry rule.
      await this.storage.delete(key).catch((deleteError: unknown) => {
        this.logger.warn(
          JSON.stringify({ event: 'recognition.orphan_delete_failed', job_id: jobId, error: describeError(deleteError) }),
        );
      });
      this.logger.error(JSON.stringify({ event: 'recognition.insert_failed', job_id: jobId, error: describeError(error) }));
      await this.limiter.decrement(limitKey);
      throw ApiError.serviceUnavailable();
    }
    try {
      await this.queue.enqueue(jobId, venueId);
    } catch (error) {
      // The job is durable as 'queued' and maintenance re-queues it, so the photo is accepted: a 503 here would
      // make the cashier upload it again and get two sets of drafts.
      this.logger.error(JSON.stringify({ event: 'recognition.enqueue_failed', job_id: jobId, error: describeError(error) }));
    }
    this.logger.log(JSON.stringify({ event: 'recognition.job_queued', job_id: jobId, user_id: userId }));
    return jobId;
  }

  async getJob(venueId: string, jobId: string): Promise<RecognitionJobView> {
    const job = await recognitionRepository.findInVenue(this.pool, venueId, jobId);
    if (!job) {
      this.logger.warn(JSON.stringify({ event: 'recognition.job_not_found', job_id: jobId }));
      throw ApiError.notFound();
    }
    // Read-only: the set is computed on every GET and never saved (FR-16a).
    const [components, pairs, pricing] = await Promise.all([
      recognitionRepository.autoAcceptedComponents(this.pool, job.id),
      recognitionRepository.categoryPairs(this.pool, venueId),
      catalogRepository.venuePricing(this.pool, venueId),
    ]);
    return { ...job, bundleSuggestion: suggestBundle(components, pairs, pricing) };
  }

  /**
   * One decision on an uncertain item. Lock order: job, then menu item and lot (inside createDraft).
   * The job lock serialises decisions of one job, so the last two parallel decisions cannot both miss the completion.
   */
  async reviewItem(
    userId: string,
    venueId: string,
    jobId: string,
    itemId: string,
    body: ReviewRequest,
  ): Promise<RecognitionItemRecord> {
    return withTransaction(this.pool, async (client) => {
      const job = await recognitionRepository.lockJobInVenue(client, venueId, jobId);
      const item = job?.items.find((candidate) => candidate.id === itemId);
      if (!job || !item) throw ApiError.notFound();
      if (item.reviewStatus !== 'pending_review') throw ApiError.itemAlreadyReviewed();

      let decided: { reviewStatus: 'accepted' | 'rejected'; name: string; quantity: number; lotId: string | null };
      if (body.decision === 'reject') {
        const extras = (['name', 'quantity', 'base_price_minor'] as const).filter((field) => body[field] !== undefined);
        if (extras.length > 0) {
          throw ApiError.validation(extras.map((field) => ({ field, issue: `${field} is allowed only for accept` })));
        }
        decided = { reviewStatus: 'rejected', name: item.name, quantity: item.quantity, lotId: null };
      } else {
        const menuItem =
          item.menuItemId === null ? null : await catalogRepository.findItem(client, venueId, item.menuItemId, true);
        let price: number;
        if (menuItem) {
          // A price the cashier typed is taken as is: the «Не в збиток» floor applies only to the default.
          price =
            body.base_price_minor ??
            lotPrice({
              menuPriceMinor: menuItem.basePriceMinor,
              itemDiscountPercent: menuItem.discountPercent,
              costPriceMinor: menuItem.costPriceMinor,
              ...(await catalogRepository.venuePricing(client, venueId)),
            }).priceMinor;
          if (price > menuItem.basePriceMinor) {
            throw ApiError.validation([
              { field: 'base_price_minor', issue: `must not exceed the menu price ${String(menuItem.basePriceMinor)}` },
            ]);
          }
        } else {
          if (body.base_price_minor === undefined) {
            throw ApiError.validation([{ field: 'base_price_minor', issue: 'is required for an item that is not on the menu' }]);
          }
          price = body.base_price_minor;
        }
        const name = body.name ?? menuItem?.name ?? item.name;
        const quantity = body.quantity ?? item.quantity;
        const timezone = await recognitionRepository.venueTimezone(client, venueId);
        const window = pickupWindow(job.createdAt, timezone);
        const lotId = await this.lots.createDraft(
          client,
          venueId,
          {
            menuItemId: menuItem?.id ?? null,
            name,
            description: null,
            basePriceMinor: price,
            quantity,
            pickupFrom: window.startsAt,
            pickupTo: window.endsAt,
            allergens: menuItem?.allergens ?? [],
            bundleItems: [],
          },
          userId,
        );
        decided = { reviewStatus: 'accepted', name, quantity, lotId };
      }

      if (!(await recognitionRepository.decideItem(client, itemId, decided))) throw ApiError.itemAlreadyReviewed();
      if (job.status === 'needs_review' && (await recognitionRepository.countPending(client, jobId)) === 0) {
        await recognitionRepository.finish(client, jobId, 'completed');
      }
      const updated = await recognitionRepository.findItem(client, itemId);
      if (!updated) throw ApiError.notFound();
      this.logger.log(
        JSON.stringify({ event: 'recognition.item_reviewed', job_id: jobId, item_id: itemId, decision: body.decision }),
      );
      return updated;
    });
  }
}
