import type { Pool } from 'pg';

export interface OpenJob {
  id: string;
  venueId: string;
  attempts: number;
}

export interface StoredImage {
  id: string;
  imageKey: string;
}

interface OpenJobRow {
  id: string;
  venue_id: string;
  attempts: number;
}

interface ImageRow {
  id: string;
  image_key: string;
}

const toOpenJob = (row: OpenJobRow): OpenJob => ({
  id: row.id,
  venueId: row.venue_id,
  attempts: row.attempts,
});

/** SQL of the maintenance run. Every time is passed in, so the run follows the injected clock, not the database's. */
export const maintenanceRepository = {
  /** `queued` jobs whose last enqueue is strictly older than the cutoff. */
  async staleQueued(pool: Pool, cutoff: Date): Promise<OpenJob[]> {
    const result = await pool.query<OpenJobRow>(
      `SELECT id, venue_id, attempts FROM recognition_jobs
       WHERE status = 'queued' AND enqueued_at < $1 ORDER BY enqueued_at`,
      [cutoff],
    );
    return result.rows.map(toOpenJob);
  },

  /** `processing` jobs not touched since before the cutoff. */
  async staleProcessing(pool: Pool, cutoff: Date): Promise<OpenJob[]> {
    const result = await pool.query<OpenJobRow>(
      `SELECT id, venue_id, attempts FROM recognition_jobs
       WHERE status = 'processing' AND updated_at < $1 ORDER BY updated_at`,
      [cutoff],
    );
    return result.rows.map(toOpenJob);
  },

  /** Records a fresh enqueue; `expected` keeps a job that moved on meanwhile untouched. */
  async markEnqueued(pool: Pool, jobId: string, now: Date, expected: 'queued' | 'processing'): Promise<boolean> {
    const result = await pool.query(
      `UPDATE recognition_jobs SET status = 'queued', enqueued_at = $2, updated_at = $2
       WHERE id = $1 AND status = $3`,
      [jobId, now, expected],
    );
    return (result.rowCount ?? 0) > 0;
  },

  async markRetriesExhausted(pool: Pool, jobId: string, now: Date): Promise<boolean> {
    const result = await pool.query(
      `UPDATE recognition_jobs
       SET status = 'failed', error_code = 'RETRIES_EXHAUSTED', updated_at = $2, finished_at = $2
       WHERE id = $1 AND status = 'processing'`,
      [jobId, now],
    );
    return (result.rowCount ?? 0) > 0;
  },

  /** Photos still in storage that belong to a final job or are at least `maxAgeMs` old. */
  async photosToDelete(pool: Pool, oldBefore: Date): Promise<StoredImage[]> {
    const result = await pool.query<ImageRow>(
      `SELECT id, image_key FROM recognition_jobs
       WHERE image_deleted_at IS NULL
         AND (status IN ('completed', 'failed', 'needs_review') OR created_at <= $1)
       ORDER BY created_at`,
      [oldBefore],
    );
    return result.rows.map((row) => ({ id: row.id, imageKey: row.image_key }));
  },

  async markImageDeleted(pool: Pool, jobId: string, now: Date): Promise<void> {
    await pool.query('UPDATE recognition_jobs SET image_deleted_at = $2 WHERE id = $1 AND image_deleted_at IS NULL', [
      jobId,
      now,
    ]);
  },
};
