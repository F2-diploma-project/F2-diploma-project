import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

/** The surprise migration; renamed to a later timestamp once the POS integration is merged (plan, slice 10). */
export const SURPRISE_MIGRATION = '1766102400000_surprise-lots';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_surprisemig`;
const HOUR = 60 * 60 * 1000;

/** One step: `down` rolls back only the newest migration. */
/** Migrations applied after the surprise one; rolled back first to reach it. */
const MIGRATIONS_AFTER_SURPRISE = 4;

function migrate(direction: 'up' | 'down', schema: string): void {
  const args = [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction];
  const result = spawnSync(process.execPath, args, { env: { ...process.env, DB_SCHEMA: schema }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

describe('Surprise lots migration', () => {
  let pool: Pool;
  let venueA: string;
  let venueB: string;
  let itemA: string;
  let itemB: string;
  let categoryCount = 0;

  const q = (sql: string, params: unknown[] = []) => pool.query(sql, params);

  async function columnNames(table: string): Promise<string[]> {
    const result = await pool.query<{ column_name: string }>(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2',
      [MIGRATION_SCHEMA, table],
    );
    return result.rows.map((row) => row.column_name);
  }

  async function venue(name: string): Promise<string> {
    const result = await q(
      `INSERT INTO venues (name, address, latitude, longitude, timezone) VALUES ($1, 'вул. Тестова, 1', 50.45, 30.52, 'Europe/Kyiv') RETURNING id`,
      [name],
    );
    return (result.rows[0] as { id: string }).id;
  }

  async function menuItem(venueId: string, price: number): Promise<string> {
    categoryCount += 1;
    const category = await q('INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id', [
      venueId,
      `Випічка ${String(categoryCount)}`,
    ]);
    const item = await q(
      "INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, 'Круасан', $3) RETURNING id",
      [venueId, (category.rows[0] as { id: string }).id, price],
    );
    return (item.rows[0] as { id: string }).id;
  }

  async function insertLot(venueId: string, fields: Record<string, unknown>): Promise<string> {
    const base: Record<string, unknown> = {
      venue_id: venueId,
      name: 'Сюрприз · Випічка',
      base_price_minor: 5000,
      quantity: 3,
      pickup_from: new Date(Date.now() + HOUR),
      pickup_to: new Date(Date.now() + 3 * HOUR),
      ...fields,
    };
    const keys = Object.keys(base);
    const result = await q(
      `INSERT INTO lots (${keys.join(', ')}) VALUES (${keys.map((_k, i) => `$${String(i + 1)}`).join(', ')}) RETURNING id`,
      Object.values(base),
    );
    return (result.rows[0] as { id: string }).id;
  }

  const surprise = { is_surprise: true, estimated_value_minor: 10000, surprise_hint: 'Випічка' };

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${MIGRATION_SCHEMA}` });
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    migrate('up', MIGRATION_SCHEMA);
    venueA = await venue('Кав’ярня А');
    venueB = await venue('Кав’ярня Б');
    itemA = await menuItem(venueA, 6000);
    itemB = await menuItem(venueB, 4000);
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    await pool.end();
  });

  it('adds the surprise columns and the link table; plain lots default to not a surprise (TC-15.1, TC-15.2)', async () => {
    expect(await columnNames('lots')).toEqual(
      expect.arrayContaining([
        'is_surprise',
        'estimated_value_minor',
        'surprise_hint',
        'photo_key',
        'estimated_value_manual',
        'price_manual',
      ]),
    );
    expect((await columnNames('lot_surprise_items')).sort()).toEqual(['lot_id', 'menu_item_id', 'venue_id']);
    const lotId = await insertLot(venueA, { name: 'Круасан' });
    const row = await q('SELECT is_surprise, estimated_value_manual, price_manual FROM lots WHERE id = $1', [lotId]);
    expect(row.rows[0]).toEqual({ is_surprise: false, estimated_value_manual: false, price_manual: false });
  });

  it('keeps a lot from being a surprise and a bundle at once (TC-8.6)', async () => {
    await expect(insertLot(venueA, { ...surprise, is_bundle: true })).rejects.toMatchObject({
      constraint: 'lots_surprise_not_bundle_check',
    });
  });

  it('keeps surprise fields off plain lots (TC-15.4)', async () => {
    await expect(insertLot(venueA, { estimated_value_minor: 10000 })).rejects.toMatchObject({
      constraint: 'lots_surprise_fields_check',
    });
    await expect(insertLot(venueA, { surprise_hint: 'Випічка' })).rejects.toMatchObject({
      constraint: 'lots_surprise_fields_check',
    });
  });

  it('requires a value, a hint and a price from 1 hryvnia strictly below the value (TC-15.5, TC-15.6)', async () => {
    const check = { constraint: 'lots_surprise_value_check' };
    await expect(insertLot(venueA, { ...surprise, base_price_minor: 10000 })).rejects.toMatchObject(check);
    await expect(insertLot(venueA, { ...surprise, base_price_minor: 99 })).rejects.toMatchObject(check);
    await expect(insertLot(venueA, { ...surprise, surprise_hint: null })).rejects.toMatchObject(check);
    await expect(insertLot(venueA, { ...surprise, estimated_value_minor: null })).rejects.toMatchObject(check);
    await expect(insertLot(venueA, { ...surprise, menu_item_id: itemA })).rejects.toMatchObject(check);
    await expect(insertLot(venueA, { ...surprise, base_price_minor: 9999 })).resolves.toEqual(expect.any(String));
  });

  it('links a surprise only to menu items of its own venue (TC-8.7, TC-9.11)', async () => {
    const lotId = await insertLot(venueA, surprise);
    await q('INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) VALUES ($1, $2, $3)', [venueA, lotId, itemA]);
    await expect(
      q('INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) VALUES ($1, $2, $3)', [venueA, lotId, itemB]),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      q('INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) VALUES ($1, $2, $3)', [venueB, lotId, itemB]),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('drops the link, not the lot, when the menu item is deleted; drops links with the lot (TC-15.7, TC-15.8)', async () => {
    const item = await menuItem(venueA, 3000);
    const lotId = await insertLot(venueA, surprise);
    await q('INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) VALUES ($1, $2, $3)', [venueA, lotId, item]);
    await q('DELETE FROM menu_items WHERE id = $1', [item]);
    expect((await q('SELECT 1 FROM lot_surprise_items WHERE lot_id = $1', [lotId])).rowCount).toBe(0);
    expect((await q('SELECT 1 FROM lots WHERE id = $1', [lotId])).rowCount).toBe(1);

    await q('INSERT INTO lot_surprise_items (venue_id, lot_id, menu_item_id) VALUES ($1, $2, $3)', [venueA, lotId, itemA]);
    await q('DELETE FROM lots WHERE id = $1', [lotId]);
    expect((await q('SELECT 1 FROM lot_surprise_items WHERE lot_id = $1', [lotId])).rowCount).toBe(0);
  });

  it('rolls back cleanly and applies again (TC-15.10 – TC-15.12)', async () => {
    await q('TRUNCATE lot_surprise_items');
    await q('DELETE FROM lots WHERE is_surprise');
    for (let i = 0; i < MIGRATIONS_AFTER_SURPRISE; i += 1) migrate('down', MIGRATION_SCHEMA);
    migrate('down', MIGRATION_SCHEMA);
    expect(await columnNames('lots')).not.toContain('is_surprise');
    expect(await columnNames('lot_surprise_items')).toEqual([]);
    migrate('up', MIGRATION_SCHEMA);
    expect(await columnNames('lots')).toContain('is_surprise');
    const applied = await q('SELECT name FROM pgmigrations WHERE name = $1', [SURPRISE_MIGRATION]);
    expect(applied.rowCount).toBe(1);
  });
});
