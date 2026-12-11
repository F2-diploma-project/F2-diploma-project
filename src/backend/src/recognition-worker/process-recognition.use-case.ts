import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { catalogRepository } from '../catalog/catalog.repository';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import type { DraftLotWriter } from '../recognition/draft-lot-writer.port';
import type { ImageStoragePort } from '../recognition/image-storage.port';
import { sniffImageType } from '../recognition/image-type';
import { recognitionRepository } from '../recognition/recognition.repository';
import { DRAFT_LOT_WRITER, IMAGE_STORAGE } from '../recognition/recognition.tokens';
import { VISION_PORT, type VisionPort } from './vision/vision.port';

const HOUR_MS = 60 * 60 * 1000;
/** Tracer value: the pickup window is now .. now + 2 hours. Real rules arrive with the draft defaults slice. */
const TRACER_PICKUP_HOURS = 2;

interface RecognisedDish {
  name: string;
  quantity: number;
  confidence: number;
}

/** Tracer reader of the fake Vision reply `{ items: [{ name, quantity, confidence }] }`; full validation comes later. */
function readDishes(raw: unknown): RecognisedDish[] {
  const items = (raw as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) throw new Error('Vision reply has no items');
  return (items as unknown[]).map((entry) => {
    const { name, quantity, confidence } = entry as Partial<RecognisedDish>;
    if (typeof name !== 'string' || !Number.isInteger(quantity) || typeof confidence !== 'number') {
      throw new Error('Vision reply item is malformed');
    }
    return { name, quantity: quantity as number, confidence };
  });
}

/**
 * Takes one queued job to completion: photo -> Vision -> draft lots -> items.
 * No database transaction is open while the Vision call runs.
 */
@Injectable()
export class ProcessRecognitionUseCase {
  private readonly logger = new Logger('RecognitionWorker');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStoragePort,
    @Inject(VISION_PORT) private readonly vision: VisionPort,
    @Inject(DRAFT_LOT_WRITER) private readonly lots: DraftLotWriter,
  ) {}

  async run(jobId: string): Promise<void> {
    const job = await recognitionRepository.findById(this.pool, jobId);
    if (job?.status !== 'queued') return;

    await recognitionRepository.markProcessing(this.pool, jobId);
    const image = await this.storage.get(job.imageKey);
    if (image === null) throw new Error('Photo is missing from the storage');
    const mimeType = sniffImageType(image);
    if (mimeType === null) throw new Error('Stored photo is not a JPEG or PNG');

    const menu = await catalogRepository.listItems(this.pool, job.venueId, null);
    const { raw } = await this.vision.recognize({ image, mimeType, menuNames: menu.map((item) => item.name), jobId });
    const dishes = readDishes(raw);

    await withTransaction(this.pool, async (client) => {
      // Lock order: job, then menu item (inside createDraft), then lot.
      await recognitionRepository.lockById(client, jobId);
      const pickupFrom = new Date();
      const pickupTo = new Date(pickupFrom.getTime() + TRACER_PICKUP_HOURS * HOUR_MS);
      let position = 0;
      for (const dish of dishes) {
        const menuItem = menu.find((item) => item.name === dish.name);
        if (!menuItem) continue;
        position += 1;
        const lotId = await this.lots.createDraft(
          client,
          job.venueId,
          {
            menuItemId: menuItem.id,
            name: menuItem.name,
            description: null,
            basePriceMinor: menuItem.basePriceMinor,
            quantity: dish.quantity,
            pickupFrom,
            pickupTo,
            allergens: menuItem.allergens,
            bundleItems: [],
          },
          job.createdBy,
        );
        await recognitionRepository.insertItem(client, {
          jobId,
          venueId: job.venueId,
          position,
          name: menuItem.name,
          quantity: dish.quantity,
          confidence: dish.confidence,
          reviewStatus: 'auto_accepted',
          box: null,
          menuItemId: menuItem.id,
          lotId,
        });
      }
      await recognitionRepository.markCompleted(client, jobId);
    });
    this.logger.log(JSON.stringify({ event: 'recognition.job_completed', job_id: jobId }));
  }
}
