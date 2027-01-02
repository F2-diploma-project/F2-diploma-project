import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_posmig`;
/** Migrations newer than the POS one, rolled back first: venue network, fiscal receipts, closing discount, surprise lots. */
const MIGRATIONS_AFTER_POS = 8;

function migrate(direction: 'up' | 'down', schema: string): void {
  const result = spawnSync(process.execPath, [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction], {
    env: { ...process.env, DB_SCHEMA: schema },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

async function columns(pool: Pool, table: string): Promise<string[]> {
  const result = await pool.query<{ n: string }>(
    `SELECT column_name AS n FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY 1`,
    [MIGRATION_SCHEMA, table],
  );
  return result.rows.map((row) => row.n);
}

async function tables(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ n: string }>(
    `SELECT table_name AS n FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1`,
    [MIGRATION_SCHEMA],
  );
  return result.rows.map((row) => row.n);
}

async function indexes(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ n: string }>(`SELECT indexname AS n FROM pg_indexes WHERE schemaname = $1`, [MIGRATION_SCHEMA]);
  return result.rows.map((row) => row.n);
}

describe('POS integration migration', () => {
  let pool: Pool;
  let venueId: string;
  let categoryId: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${MIGRATION_SCHEMA}` });
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    migrate('up', MIGRATION_SCHEMA);
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    await pool.end();
  });

  async function seed(): Promise<void> {
    const venue = await pool.query<{ id: string }>(
      `INSERT INTO venues (name, address, latitude, longitude) VALUES ('Пекарня', 'вул. Хрещатик, 1', 50.45, 30.52) RETURNING id`,
    );
    venueId = venue.rows[0]?.id ?? '';
    const category = await pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id`, [venueId]);
    categoryId = category.rows[0]?.id ?? '';
  }

  async function insertMenuItem(source: string, externalId: string | null, name = 'Круасан'): Promise<void> {
    await pool.query(
      `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, source, external_id) VALUES ($1, $2, $3, 6500, $4, $5)`,
      [venueId, categoryId, name, source, externalId],
    );
  }

  it('creates the POS tables, columns and indexes (TC-13.4)', async () => {
    expect(await tables(pool)).toEqual(expect.arrayContaining(['pos_connections', 'pos_import_runs']));
    expect(await columns(pool, 'pos_connections')).toEqual(
      expect.arrayContaining([
        'venue_id', 'provider', 'account', 'token_ciphertext', 'token_nonce', 'token_tag', 'token_key_id', 'status',
        'import_time', 'pickup_from', 'pickup_to', 'publish_immediately', 'last_success_at',
      ]),
    );
    expect(await columns(pool, 'pos_import_runs')).toEqual(
      expect.arrayContaining([
        'id', 'venue_id', 'kind', 'trigger', 'status', 'warning_code', 'created', 'updated', 'skipped', 'floor_applied',
        'error_code', 'idempotency_key', 'payload', 'created_at', 'started_at', 'finished_at',
      ]),
    );
    expect(await columns(pool, 'venues')).toEqual(expect.arrayContaining(['lot_discount_percent', 'min_markup_percent']));
    expect(await columns(pool, 'menu_items')).toEqual(
      expect.arrayContaining(['source', 'external_id', 'discount_percent', 'cost_price_minor']),
    );
    expect(await columns(pool, 'lots')).toContain('pos_import_date');
    expect(await indexes(pool)).toContain('orders_lot_idx');
  });

  it('applies the documented defaults to a new venue and a new menu item', async () => {
    await seed();
    await insertMenuItem('manual', null);

    const venue = await pool.query<{ d: number; m: number }>(`SELECT lot_discount_percent AS d, min_markup_percent AS m FROM venues WHERE id = $1`, [venueId]);
    expect(venue.rows[0]).toEqual({ d: 50, m: 0 });
    const item = await pool.query<{ source: string; cost: number | null }>(`SELECT source, cost_price_minor AS cost FROM menu_items WHERE venue_id = $1`, [venueId]);
    expect(item.rows[0]).toEqual({ source: 'manual', cost: null });
  });

  it('rejects a venue discount outside 10-90 and a markup outside 0-100', async () => {
    await expect(pool.query(`UPDATE venues SET lot_discount_percent = 9 WHERE id = $1`, [venueId])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(`UPDATE venues SET lot_discount_percent = 91 WHERE id = $1`, [venueId])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(`UPDATE venues SET min_markup_percent = 101 WHERE id = $1`, [venueId])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(`UPDATE venues SET min_markup_percent = -1 WHERE id = $1`, [venueId])).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects source = pos without external_id, and a duplicate (venue, external_id) (TC-13.4)', async () => {
    await expect(insertMenuItem('pos', null, 'Без коду')).rejects.toMatchObject({ code: '23514' });
    await insertMenuItem('pos', '101', 'Круасан з мигдалем');
    await expect(insertMenuItem('pos', '101', 'Дубль')).rejects.toMatchObject({ code: '23505' });
  });

  it('allows several manual items with the same name and no external_id', async () => {
    await insertMenuItem('manual', null, 'Ручна 1');
    await insertMenuItem('manual', null, 'Ручна 2');
  });

  it('allows only one lot per (venue, menu item, pos_import_date) (TC-13.5)', async () => {
    const item = await pool.query<{ id: string }>(`SELECT id FROM menu_items WHERE external_id = '101'`);
    const menuItemId = item.rows[0]?.id ?? '';
    const insertLot = (date: string | null): Promise<unknown> =>
      pool.query(
        `INSERT INTO lots (venue_id, menu_item_id, name, base_price_minor, quantity, pickup_from, pickup_to, pos_import_date)
         VALUES ($1, $2, 'Лот', 1000, 1, now(), now() + interval '1 hour', $3)`,
        [venueId, menuItemId, date],
      );

    await insertLot('2026-12-22');
    await expect(insertLot('2026-12-22')).rejects.toMatchObject({ code: '23505' });
    await insertLot('2026-12-23');
    await insertLot(null);
    await insertLot(null);
  });

  it('allows one pos_connections row per venue and one venue per (provider, account)', async () => {
    const insertConnection = (id: string, account: string): Promise<unknown> =>
      pool.query(
        `INSERT INTO pos_connections (venue_id, provider, account, token_ciphertext, token_nonce, token_tag, token_key_id, status)
         VALUES ($1, 'poster', $2, '\\x01', '\\x000000000000000000000000', '\\x00000000000000000000000000000000', 1, 'connected')`,
        [id, account],
      );
    await insertConnection(venueId, 'cafe-zhyto');
    await expect(insertConnection(venueId, 'other')).rejects.toMatchObject({ code: '23505' });

    const second = await pool.query<{ id: string }>(
      `INSERT INTO venues (name, address, latitude, longitude) VALUES ('Інша', 'вул. 2', 50.4, 30.5) RETURNING id`,
    );
    await expect(insertConnection(second.rows[0]?.id ?? '', 'cafe-zhyto')).rejects.toMatchObject({ code: '23505' });
  });

  it('allows only one queued or running non-webhook import per venue, and unique idempotency keys', async () => {
    const insertRun = (kind: string, status: string, key: string): Promise<unknown> =>
      pool.query(
        `INSERT INTO pos_import_runs (venue_id, kind, trigger, status, idempotency_key) VALUES ($1, $2, 'manual', $3, $4)`,
        [venueId, kind, status, key],
      );
    await insertRun('menu', 'queued', 'manual:1');
    await expect(insertRun('stock', 'running', 'manual:2')).rejects.toMatchObject({ code: '23505' });
    await expect(insertRun('menu', 'succeeded', 'manual:1')).rejects.toMatchObject({ code: '23505' });
    await insertRun('menu', 'succeeded', 'manual:3');
    await insertRun('webhook', 'queued', 'webhook:abc');
  });

  it('rolls back and re-applies on existing data without touching it (TC-13.4)', async () => {
    const before = await pool.query(`SELECT id, name, base_price_minor FROM menu_items ORDER BY id`);
    expect(before.rowCount).toBeGreaterThan(0);

    // The surprise-lots migration is newer: step it down first, then exactly the POS one.
    await pool.query(`DELETE FROM pos_import_runs`);
    await pool.query(`DELETE FROM pos_connections`);
    await pool.query(`DELETE FROM lots WHERE pos_import_date IS NOT NULL`);
    await pool.query(`DELETE FROM menu_items WHERE source = 'pos'`);
    const manual = await pool.query(`SELECT id, name, base_price_minor FROM menu_items ORDER BY id`);
    for (let i = 0; i < MIGRATIONS_AFTER_POS; i += 1) migrate('down', MIGRATION_SCHEMA);
    migrate('down', MIGRATION_SCHEMA);

    expect(await tables(pool)).not.toContain('pos_connections');
    expect(await tables(pool)).not.toContain('pos_import_runs');
    expect(await columns(pool, 'menu_items')).not.toContain('source');
    expect(await columns(pool, 'lots')).not.toContain('pos_import_date');
    expect(await columns(pool, 'venues')).not.toContain('lot_discount_percent');
    expect(await tables(pool)).toContain('lots');
    const afterDown = await pool.query(`SELECT id, name, base_price_minor FROM menu_items ORDER BY id`);
    expect(afterDown.rows).toEqual(manual.rows);

    migrate('up', MIGRATION_SCHEMA);

    expect(await tables(pool)).toEqual(expect.arrayContaining(['pos_connections', 'pos_import_runs']));
    const afterUp = await pool.query(`SELECT id, name, base_price_minor FROM menu_items ORDER BY id`);
    expect(afterUp.rows).toEqual(manual.rows);
    await expect(insertMenuItem('pos', null, 'Знову без коду')).rejects.toMatchObject({ code: '23514' });
  });
});
