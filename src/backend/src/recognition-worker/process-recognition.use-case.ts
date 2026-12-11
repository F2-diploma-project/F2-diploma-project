import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { Pool } from 'pg';
import { catalogRepository } from '../catalog/catalog.repository';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { classifyItem } from '../recognition/domain/confidence.policy';
import { draftPrice, pickupWindow } from '../recognition/domain/draft-defaults';
import { matchMenuItem, normalizeName } from '../recognition/domain/menu-matcher';
import { VisionItem, VisionResponseValidator } from '../recognition/domain/vision-response.validator';
import type { DraftLotWriter } from '../recognition/draft-lot-writer.port';
import type { ImageStoragePort } from '../recognition/image-storage.port';
import { sniffImageType } from '../recognition/image-type';
import { type JobErrorCode, type NewItem, recognitionRepository } from '../recognition/recognition.repository';
import { DRAFT_LOT_WRITER, IMAGE_STORAGE } from '../recognition/recognition.tokens';
import { VISION_PORT, type VisionPort } from './vision/vision.port';

const FINAL_STATUSES = ['completed', 'failed', 'needs_review'];

/**
 * Takes one queued job to its final state: photo -> Vision -> validated items -> draft lots.
 * Three steps: a short transaction that claims the job, the slow work with no transaction open,
 * and one final transaction that writes every item and lot or none of them.
 */
@Injectable()
export class ProcessRecognitionUseCase {
  private readonly logger = new Logger('RecognitionWorker');
  private readonly validator = new VisionResponseValidator();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    @Inject(VISION_PORT) private readonly vision: VisionPort,
    @Inject(DRAFT_LOT_WRITER) private readonly lots: DraftLotWriter,
  ) {}

  async run(jobId: string): Promise<void> {
    const job = await withTransaction(this.pool, async (client) => {
      const locked = await recognitionRepository.lockJob(client, jobId);
      if (!locked || FINAL_STATUSES.includes(locked.status)) return null;
      await recognitionRepository.markProcessing(client, jobId);
      return locked;
    });
    if (!job) return;

    const image = await this.storage.get(job.imageKey);
    if (image === null) throw new Error('Photo is missing from the storage');
    const mimeType = sniffImageType(image);
    if (mimeType === null) throw new Error('Stored photo is not a JPEG or PNG');

    const menu = await catalogRepository.listItems(this.pool, job.venueId, null);
    const { raw } = await this.vision.recognize({ image, mimeType, menuNames: menu.map((item) => item.name), jobId });

    const checked = this.validator.validate(raw);
    if (!checked.ok) {
      await this.fail(jobId, checked.code);
      throw new UnrecoverableError(checked.code);
    }
    const timezone = await recognitionRepository.venueTimezone(this.pool, job.venueId);
    const window = pickupWindow(job.createdAt, timezone);

    const status = await withTransaction(this.pool, async (client) => {
      // Lock order: job, then menu item (inside createDraft), then lot.
      const locked = await recognitionRepository.lockJob(client, jobId);
      if (!locked || FINAL_STATUSES.includes(locked.status)) return null;

      const rows: NewItem[] = [];
      for (const [index, dish] of checked.items.entries()) {
        rows.push(await this.buildItem(client, job, index + 1, dish, menu, window));
      }
      await recognitionRepository.insertItems(client, rows);
      const finalStatus = rows.every((row) => row.reviewStatus === 'auto_accepted') ? 'completed' : 'needs_review';
      await recognitionRepository.finish(client, jobId, finalStatus);
      return finalStatus;
    });
    if (status !== null) {
      this.logger.log(JSON.stringify({ event: 'recognition.job_finished', job_id: jobId, status }));
    }
  }

  private async fail(jobId: string, code: JobErrorCode): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const locked = await recognitionRepository.lockJob(client, jobId);
      if (locked && !FINAL_STATUSES.includes(locked.status)) await recognitionRepository.markFailed(client, jobId, code);
    });
    this.logger.warn(JSON.stringify({ event: 'recognition.job_failed', job_id: jobId, error_code: code }));
  }

  private async buildItem(
    client: Parameters<DraftLotWriter['createDraft']>[0],
    job: { id: string; venueId: string; createdBy: string },
    position: number,
    dish: VisionItem,
    menu: Awaited<ReturnType<typeof catalogRepository.listItems>>,
    window: { startsAt: Date; endsAt: Date },
  ): Promise<NewItem> {
    // A name that is only spaces never matches a menu item; the item is kept for the cashier to review.
    const menuItem = normalizeName(dish.name) === '' ? null : matchMenuItem(dish.name, menu);
    const base = {
      jobId: job.id,
      venueId: job.venueId,
      position,
      quantity: dish.quantity,
      confidence: dish.confidence,
      box: dish.box,
    };
    const pending: NewItem = { ...base, name: dish.name, reviewStatus: 'pending_review', menuItemId: null, lotId: null };
    if (!menuItem) return pending;
    if (classifyItem(dish.confidence, true) === 'pending_review') return { ...pending, menuItemId: menuItem.id };

    try {
      const lotId = await this.lots.createDraft(
        client,
        job.venueId,
        {
          menuItemId: menuItem.id,
          name: menuItem.name,
          description: null,
          basePriceMinor: draftPrice(menuItem.basePriceMinor),
          quantity: dish.quantity,
          pickupFrom: window.startsAt,
          pickupTo: window.endsAt,
          allergens: menuItem.allergens,
          bundleItems: [],
        },
        job.createdBy,
      );
      return { ...base, name: menuItem.name, reviewStatus: 'auto_accepted', menuItemId: menuItem.id, lotId };
    } catch (error) {
      // The menu item was deleted after the menu was read: nothing was written, so the item goes to review.
      if (error instanceof HttpException && error.getStatus() === 404) return pending;
      throw error;
    }
  }
}
