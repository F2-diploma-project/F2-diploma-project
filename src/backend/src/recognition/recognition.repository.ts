import { Pool, PoolClient } from 'pg';

import type { BundleComponent, CategoryPair } from './domain/bundle-suggester';

type Db = Pool | PoolClient;

export const JOB_STATUSES = ['queued', 'processing', 'completed', 'failed', 'needs_review'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobErrorCode =
  | 'TENANT_MISMATCH'
  | 'IMAGE_MISSING'
  | 'IMAGE_CORRUPT'
  | 'VISION_REJECTED'
  | 'SCHEMA_INVALID'
  | 'EMPTY_RESULT'
  | 'RETRIES_EXHAUSTED'
  | 'DAILY_LIMIT_REACHED';
export const ITEM_REVIEW_STATUSES = ['auto_accepted', 'pending_review', 'accepted', 'rejected'] as const;
export type ItemReviewStatus = (typeof ITEM_REVIEW_STATUSES)[number];

export interface ItemBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecognitionItemRecord {
  id: string;
  jobId: string;
  venueId: string;
  position: number;
  name: string;
  quantity: number;
  confidence: number;
  reviewStatus: ItemReviewStatus;
  box: ItemBox | null;
  menuItemId: string | null;
  lotId: string | null;
}

export interface RecognitionJobRecord {
  id: string;
  venueId: string;
  createdBy: string;
  imageKey: string;
  status: JobStatus;
  errorCode: string | null;
  attempts: number;
  createdAt: Date;
  enqueuedAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
  imageDeletedAt: Date | null;
  items: RecognitionItemRecord[];
}

export interface NewJob {
  id: string;
  venueId: string;
  createdBy: string;
  imageKey: string;
}

export interface NewItem {
  jobId: string;
  venueId: string;
  position: number;
  name: string;
  quantity: number;
  confidence: number;
  reviewStatus: ItemReviewStatus;
  box: ItemBox | null;
  menuItemId: string | null;
  lotId: string | null;
}

interface JobRow {
  id: string;
  venue_id: string;
  created_by: string;
  image_key: string;
  status: JobStatus;
  error_code: string | null;
  attempts: number;
  created_at: Date;
  enqueued_at: Date;
  updated_at: Date;
  finished_at: Date | null;
  image_deleted_at: Date | null;
}

interface ItemRow {
  id: string;
  job_id: string;
  venue_id: string;
  position: number;
  name: string;
  quantity: number;
  confidence: string;
  review_status: ItemReviewStatus;
  box: ItemBox | null;
  menu_item_id: string | null;
  lot_id: string | null;
}

const JOB_COLUMNS = `id, venue_id, created_by, image_key, status, error_code, attempts,
  created_at, enqueued_at, updated_at, finished_at, image_deleted_at`;

function toItem(row: ItemRow): RecognitionItemRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    venueId: row.venue_id,
    position: row.position,
    name: row.name,
    quantity: row.quantity,
    // numeric(4,3) arrives as a string.
    confidence: Number(row.confidence),
    reviewStatus: row.review_status,
    box: row.box,
    menuItemId: row.menu_item_id,
    lotId: row.lot_id,
  };
}

function toJob(row: JobRow, items: RecognitionItemRecord[]): RecognitionJobRecord {
  return {
    id: row.id,
    venueId: row.venue_id,
    createdBy: row.created_by,
    imageKey: row.image_key,
    status: row.status,
    errorCode: row.error_code,
    attempts: row.attempts,
    createdAt: row.created_at,
    enqueuedAt: row.enqueued_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    imageDeletedAt: row.image_deleted_at,
    items,
  };
}

async function loadItems(db: Db, jobId: string): Promise<RecognitionItemRecord[]> {
  const result = await db.query<ItemRow>(
    `SELECT id, job_id, venue_id, position, name, quantity, confidence, review_status, box, menu_item_id, lot_id
     FROM recognition_items WHERE job_id = $1 ORDER BY position`,
    [jobId],
  );
  return result.rows.map(toItem);
}

async function load(db: Db, sql: string, params: unknown[]): Promise<RecognitionJobRecord | null> {
  const result = await db.query<JobRow>(sql, params);
  const row = result.rows[0];
  if (!row) return null;
  return toJob(row, await loadItems(db, row.id));
}

/** SQL of the `recognition` module (recognition_jobs and recognition_items). */
export const recognitionRepository = {
  /** Allocated before the photo is stored, because the storage key contains the job id. */
  async newJobId(db: Db): Promise<string> {
    const result = await db.query<{ id: string }>('SELECT uuidv7() AS id');
    const row = result.rows[0];
    if (!row) throw new Error('Job id was not generated');
    return row.id;
  },

  async insertQueued(db: Db, job: NewJob): Promise<void> {
    await db.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status)
       VALUES ($1, $2, $3, $4, 'queued')`,
      [job.id, job.venueId, job.createdBy, job.imageKey],
    );
  },

  /** A job of this venue with its items; null for a missing job and for a job of another venue alike. */
  findInVenue(db: Db, venueId: string, jobId: string): Promise<RecognitionJobRecord | null> {
    return load(db, `SELECT ${JOB_COLUMNS} FROM recognition_jobs WHERE id = $1 AND venue_id = $2`, [jobId, venueId]);
  },

  /** For the Worker, which has no venue yet: it checks the venue against the image key itself. */
  findById(db: Db, jobId: string): Promise<RecognitionJobRecord | null> {
    return load(db, `SELECT ${JOB_COLUMNS} FROM recognition_jobs WHERE id = $1`, [jobId]);
  },

  /** Locks the job row until the end of the transaction; null when it does not exist. */
  async lockJob(client: PoolClient, jobId: string): Promise<RecognitionJobRecord | null> {
    return load(client, `SELECT ${JOB_COLUMNS} FROM recognition_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
  },

  /** Locks a job of this venue; null for a missing job and for a job of another venue alike. */
  lockJobInVenue(client: PoolClient, venueId: string, jobId: string): Promise<RecognitionJobRecord | null> {
    return load(client, `SELECT ${JOB_COLUMNS} FROM recognition_jobs WHERE id = $1 AND venue_id = $2 FOR UPDATE`, [jobId, venueId]);
  },

  /** The last guarantee against a double decision: only a still pending item changes. False when it did not. */
  async decideItem(
    client: PoolClient,
    itemId: string,
    decision: { reviewStatus: 'accepted' | 'rejected'; name: string; quantity: number; lotId: string | null },
  ): Promise<boolean> {
    const result = await client.query(
      `UPDATE recognition_items SET review_status = $2, name = $3, quantity = $4, lot_id = $5
       WHERE id = $1 AND review_status = 'pending_review'`,
      [itemId, decision.reviewStatus, decision.name, decision.quantity, decision.lotId],
    );
    return result.rowCount === 1;
  },

  async countPending(client: PoolClient, jobId: string): Promise<number> {
    const result = await client.query<{ n: string }>(
      `SELECT count(*) AS n FROM recognition_items WHERE job_id = $1 AND review_status = 'pending_review'`,
      [jobId],
    );
    return Number(result.rows[0]?.n);
  },

  async findItem(client: PoolClient, itemId: string): Promise<RecognitionItemRecord | null> {
    const result = await client.query<ItemRow>(
      `SELECT id, job_id, venue_id, position, name, quantity, confidence, review_status, box, menu_item_id, lot_id
       FROM recognition_items WHERE id = $1`,
      [itemId],
    );
    const row = result.rows[0];
    return row ? toItem(row) : null;
  },

  /** The Worker picked the job up: one more attempt is counted. */
  async markProcessing(db: Db, jobId: string): Promise<void> {
    await db.query(
      `UPDATE recognition_jobs SET status = 'processing', attempts = LEAST(attempts + 1, 4), updated_at = clock_timestamp()
       WHERE id = $1`,
      [jobId],
    );
  },

  /** Writes the items of one job; a position that already exists is skipped, so a redelivery cannot duplicate. */
  async insertItems(client: PoolClient, items: NewItem[]): Promise<void> {
    for (const item of items) {
      await client.query(
        `INSERT INTO recognition_items
           (job_id, venue_id, position, name, quantity, confidence, review_status, box, menu_item_id, lot_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (job_id, position) DO NOTHING`,
        [
          item.jobId,
          item.venueId,
          item.position,
          item.name,
          item.quantity,
          item.confidence,
          item.reviewStatus,
          item.box === null ? null : JSON.stringify(item.box),
          item.menuItemId,
          item.lotId,
        ],
      );
    }
  },

  /** The job reached `completed` or `needs_review`. */
  async finish(db: Db, jobId: string, status: 'completed' | 'needs_review'): Promise<void> {
    await db.query(
      `UPDATE recognition_jobs
       SET status = $2, updated_at = clock_timestamp(), finished_at = clock_timestamp()
       WHERE id = $1`,
      [jobId, status],
    );
  },

  async markFailed(db: Db, jobId: string, errorCode: JobErrorCode): Promise<void> {
    await db.query(
      `UPDATE recognition_jobs
       SET status = 'failed', error_code = $2, updated_at = clock_timestamp(), finished_at = clock_timestamp()
       WHERE id = $1`,
      [jobId, errorCode],
    );
  },

  /** Auto-accepted items with the menu data a set is built from (menu item name, price, cost, discount, category). */
  async autoAcceptedComponents(db: Db, jobId: string): Promise<BundleComponent[]> {
    const result = await db.query<{
      name: string;
      category_id: string;
      quantity: number;
      base_price_minor: number;
      cost_price_minor: number | null;
      discount_percent: number | null;
    }>(
      `SELECT m.name, m.category_id, i.quantity, m.base_price_minor, m.cost_price_minor, m.discount_percent
       FROM recognition_items i JOIN menu_items m ON m.id = i.menu_item_id AND m.venue_id = i.venue_id
       WHERE i.job_id = $1 AND i.review_status = 'auto_accepted' AND m.category_id IS NOT NULL
       ORDER BY i.position`,
      [jobId],
    );
    return result.rows.map((row) => ({
      name: row.name,
      categoryId: row.category_id,
      quantity: row.quantity,
      menuPriceMinor: row.base_price_minor,
      costPriceMinor: row.cost_price_minor,
      itemDiscountPercent: row.discount_percent,
    }));
  },

  /** The venue's category pairs, stored ordered (a < b). */
  async categoryPairs(db: Db, venueId: string): Promise<CategoryPair[]> {
    const result = await db.query<{ category_a_id: string; category_b_id: string }>(
      'SELECT category_a_id, category_b_id FROM category_pairs WHERE venue_id = $1',
      [venueId],
    );
    return result.rows.map((row) => ({ categoryAId: row.category_a_id, categoryBId: row.category_b_id }));
  },

  /** The venue's time zone (an IANA name), which decides the pickup window. */
  async venueTimezone(db: Db, venueId: string): Promise<string> {
    const result = await db.query<{ timezone: string }>('SELECT timezone FROM venues WHERE id = $1', [venueId]);
    const row = result.rows[0];
    if (!row) throw new Error('Venue of the job does not exist');
    return row.timezone;
  },
};
