import { randomUUID } from 'node:crypto';
import { POS_STALE_RUNNING_AFTER_MS, PosMaintenanceUseCase } from '../src/pos-worker/pos-maintenance';
import type { PosImportQueue } from '../src/pos/pos.queue';
import { createFastQueue } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';

describe('POS maintenance: a run stuck in running', () => {
  let t: TestApp;
  let queue: PosImportQueue;
  let maintenance: PosMaintenanceUseCase;
  let venueId: string;

  beforeAll(async () => {
    t = await createTestApp();
    queue = createFastQueue(30);
    maintenance = new PosMaintenanceUseCase(t.pool, queue);
  });

  afterAll(async () => {
    await queue.close();
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
  });

  async function runningSince(msAgo: number, now: Date): Promise<string> {
    const result = await t.pool.query<{ id: string }>(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key, status, started_at)
       VALUES ($1, 'stock', 'manual', $2, 'running', $3) RETURNING id`,
      [venueId, `manual:${randomUUID()}`, new Date(now.getTime() - msAgo)],
    );
    return result.rows[0]?.id ?? '';
  }

  async function statusOf(id: string): Promise<{ status: string; error_code: string | null }> {
    const result = await t.pool.query<{ status: string; error_code: string | null }>(
      'SELECT status::text AS status, error_code FROM pos_import_runs WHERE id = $1',
      [id],
    );
    return result.rows[0] ?? { status: 'missing', error_code: null };
  }

  it('fails a running run with no live job after the limit, so the next import can start', async () => {
    const now = new Date();
    const id = await runningSince(POS_STALE_RUNNING_AFTER_MS + 60_000, now);
    const report = await maintenance.run(now);
    expect(report.failedStuck).toBe(1);
    expect(await statusOf(id)).toEqual({ status: 'failed', error_code: 'internal_error' });
    await t.pool.query(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key) VALUES ($1, 'stock', 'manual', $2)`,
      [venueId, `manual:${randomUUID()}`],
    );
  });

  it('leaves a running run younger than the limit alone', async () => {
    const now = new Date();
    const id = await runningSince(POS_STALE_RUNNING_AFTER_MS - 60_000, now);
    const report = await maintenance.run(now);
    expect(report.failedStuck).toBe(0);
    expect((await statusOf(id)).status).toBe('running');
  });

  it('leaves a running run with a live BullMQ job (waiting for a retry) alone', async () => {
    const now = new Date();
    const id = await runningSince(POS_STALE_RUNNING_AFTER_MS + 60_000, now);
    await queue.enqueue({ runId: id, venueId }); // no worker here, so the job stays waiting
    const report = await maintenance.run(now);
    expect(report.failedStuck).toBe(0);
    expect((await statusOf(id)).status).toBe('running');
  });
});
