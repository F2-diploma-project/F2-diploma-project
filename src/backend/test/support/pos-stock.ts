import { randomUUID } from 'node:crypto';
import { localDate, localParts, wallClockToInstant } from '../../src/common/venue-time';
import { PosImportQueue } from '../../src/pos/pos.queue';
import { LEFTOVER_TYPE, type PosterLeftover } from './fake-poster';
import type { TestApp } from './test-app';

export const ACCOUNT = 'cafe-zhyto';
export const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c51d3';
export const KYIV = 'Europe/Kyiv';
const KYIV_TODAY = localParts(new Date(), 'Europe/Kyiv');
/**
 * The fixed "now" of the POS worker in these tests (POS_CLOCK): 12:00 in Kyiv (19:00 in Tokyo) of the day the tests
 * started, so a run near local midnight sees the same day and window as any other.
 */
export const POS_NOW = wallClockToInstant('Europe/Kyiv', KYIV_TODAY.year, KYIV_TODAY.month, KYIV_TODAY.day, 12);
export const posClock = (): Date => POS_NOW;
/** A pickup window later in the day than POS_NOW (in Kyiv and in Tokyo). */
export const LATE_WINDOW = { from: '23:50', to: '23:59' } as const;
/** A window at the very start of the day: already passed at POS_NOW. */
export const PASSED_WINDOW = { from: '00:00', to: '00:01' } as const;

export async function waitFor<T>(read: () => Promise<T | undefined>, what: string, timeoutMs = 20000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A Poster leftover row as storage.getStorageLeftovers sends it (all numbers are strings); goods by default. */
export function leftover(
  ingredientId: string,
  left: string,
  unit: PosterLeftover['ingredient_unit'] = 'p',
  type: string = LEFTOVER_TYPE.goods,
): PosterLeftover {
  return {
    ingredient_id: ingredientId,
    ingredient_name: `item ${ingredientId}`,
    ingredient_left: left,
    ingredient_unit: unit,
    ingredients_type: type,
    storage_ingredient_left: left,
    prime_cost: '0',
    hidden: '0',
  };
}

export interface RunRow {
  id: string;
  kind: string;
  trigger: string;
  status: string;
  created: number;
  updated: number;
  skipped: number;
  floor_applied: number;
  error_code: string | null;
  warning_code: string | null;
  idempotency_key: string;
}

export interface LotRow {
  id: string;
  menu_item_id: string | null;
  external_id: string | null;
  name: string;
  quantity: number;
  base_price_minor: number;
  status: string;
  allergens: string[];
  pos_import_date: string | null;
  from_local: string;
  to_local: string;
  from_date: string;
}

const RUN_COLUMNS = `id, kind, trigger, status, created, updated, skipped, floor_applied, error_code, warning_code, idempotency_key`;

/** Test-owned producer with a short back-off; the Worker in the test process consumes what it adds. */
export function createFastQueue(backoffDelayMs = 30): PosImportQueue {
  return new PosImportQueue(process.env.REDIS_URL ?? '', { backoffDelayMs });
}

/** Records a manual stock run for the venue and queues it; returns its id. */
export async function startStockRun(t: TestApp, queue: PosImportQueue, venueId: string): Promise<string> {
  const result = await t.pool.query<{ id: string }>(
    `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key) VALUES ($1, 'stock', 'manual', $2) RETURNING id`,
    [venueId, `manual:${randomUUID()}`],
  );
  const id = result.rows[0]?.id ?? '';
  await queue.enqueue({ runId: id, venueId });
  return id;
}

export async function finishedRun(t: TestApp, runId: string): Promise<RunRow> {
  return waitFor(async () => {
    const result = await t.pool.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM pos_import_runs WHERE id = $1`, [runId]);
    const row = result.rows[0];
    return row && ['succeeded', 'failed', 'skipped'].includes(row.status) ? row : undefined;
  }, `run ${runId} to finish`);
}

export async function runStock(t: TestApp, queue: PosImportQueue, venueId: string): Promise<RunRow> {
  return finishedRun(t, await startStockRun(t, queue, venueId));
}

export async function runsOf(t: TestApp, venueId: string, kind?: string): Promise<RunRow[]> {
  const result = await t.pool.query<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM pos_import_runs WHERE venue_id = $1 AND ($2::text IS NULL OR kind::text = $2) ORDER BY created_at, id`,
    [venueId, kind ?? null],
  );
  return result.rows;
}

export async function setWindow(t: TestApp, venueId: string, window: { from: string; to: string }): Promise<void> {
  await t.pool.query(`UPDATE pos_connections SET pickup_from = $2, pickup_to = $3 WHERE venue_id = $1`, [venueId, window.from, window.to]);
}

/** The venue's lots with the pickup window as venue local wall-clock time. */
export async function lotsOf(t: TestApp, venueId: string, timezone = KYIV): Promise<LotRow[]> {
  const result = await t.pool.query<LotRow>(
    `SELECT l.id, l.menu_item_id, m.external_id, l.name, l.quantity, l.base_price_minor, l.status::text AS status, l.allergens,
            l.pos_import_date::text AS pos_import_date,
            (l.pickup_from AT TIME ZONE $2)::time::text AS from_local, (l.pickup_to AT TIME ZONE $2)::time::text AS to_local,
            (l.pickup_from AT TIME ZONE $2)::date::text AS from_date
     FROM lots l LEFT JOIN menu_items m ON m.id = l.menu_item_id
     WHERE l.venue_id = $1 ORDER BY l.created_at, l.id`,
    [venueId, timezone],
  );
  return result.rows;
}

/** The venue's local date at POS_NOW (the day of the lots and of `schedule:<date>`). */
export function venueToday(timezone = KYIV): string {
  return localDate(POS_NOW, timezone);
}

/** A confirmed order of `quantity` pieces on the lot. */
export async function buyLot(t: TestApp, venueId: string, lotId: string, quantity: number, remaining: number): Promise<void> {
  await t.pool.query(
    `INSERT INTO orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at, request_hash, confirmation_code, remaining_quantity, status)
     VALUES ($1, $2, $3, $4, 5000, 'UAH', now(), $5, $6, $7, 'confirmed')`,
    [randomUUID(), venueId, lotId, quantity, Buffer.from('hash'), randomUUID().slice(0, 8).toUpperCase(), remaining],
  );
}
