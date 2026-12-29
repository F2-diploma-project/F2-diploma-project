import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_fismig`;
/** Migrations newer than the fiscal one (venue network), rolled back first. */
const MIGRATIONS_AFTER_FISCAL = 1;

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

describe('fiscal receipts migration (PRD 6.6, architecture D3)', () => {
  let pool: Pool;
  let venueId: string;
  let orderId: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${MIGRATION_SCHEMA}` });
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    migrate('up', MIGRATION_SCHEMA);
    const venue = await pool.query<{ id: string }>(
      `INSERT INTO venues (name, address, latitude, longitude) VALUES ('Пекарня', 'вул. Хрещатик, 1', 50.45, 30.52) RETURNING id`,
    );
    venueId = venue.rows[0]?.id ?? '';
    const lot = await pool.query<{ id: string }>(
      `INSERT INTO lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to)
       VALUES ($1, 'Круасан', 4500, 5, now(), now() + interval '2 hours') RETURNING id`,
      [venueId],
    );
    orderId = randomUUID();
    await pool.query(
      `INSERT INTO orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at, request_hash,
                           confirmation_code, remaining_quantity)
       VALUES ($1, $2, $3, 2, 2700, 'UAH', now(), '\\x00', 'AAA-111', 3)`,
      [orderId, venueId, lot.rows[0]?.id],
    );
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    await pool.end();
  });

  function receipt(fields: Record<string, unknown> = {}): Promise<unknown> {
    const row: Record<string, unknown> = {
      venue_id: venueId,
      order_id: orderId,
      kind: 'sale',
      item_code: 'lot-1',
      item_name: 'Круасан',
      quantity: 2,
      unit_price_minor: 2700,
      total_minor: 5400,
      ...fields,
    };
    const names = Object.keys(row);
    return pool.query(
      `INSERT INTO fiscal_receipts (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
      Object.values(row),
    );
  }

  it('creates the fiscal tables and the refunded columns of orders', async () => {
    expect(await columns(pool, 'fiscal_connections')).toEqual(
      expect.arrayContaining(['venue_id', 'provider', 'license_key_ciphertext', 'pin_ciphertext', 'key_id', 'enabled', 'status', 'version']),
    );
    expect(await columns(pool, 'fiscal_receipts')).toEqual(
      expect.arrayContaining(['id', 'order_id', 'kind', 'status', 'related_receipt_id', 'attempts', 'submitted_at', 'fiscal_code', 'tax_url', 'error_code']),
    );
    expect(await columns(pool, 'orders')).toEqual(expect.arrayContaining(['refunded_at', 'refunded_by']));
  });

  it('keeps the receipt rules in the database: totals, one receipt per kind, issued and failed states, fixed codes', async () => {
    await expect(receipt({ total_minor: 1 })).rejects.toThrow(/check/);
    await expect(receipt({ status: 'issued' })).rejects.toThrow(/fiscal_receipts_issued_check/);
    await expect(receipt({ status: 'failed' })).rejects.toThrow(/fiscal_receipts_failed_check/);
    await expect(receipt({ status: 'failed', error_code: 'some provider text' })).rejects.toThrow(/fiscal_receipts_error_code_check/);
    await receipt();
    await expect(receipt()).rejects.toThrow(/fiscal_receipts_order_kind_key/);
    await expect(receipt({ kind: 'refund' })).rejects.toThrow(/fiscal_receipts_related_check/);
  });

  it('keeps refunded_at in step with the refunded state', async () => {
    await expect(pool.query(`UPDATE orders SET refunded_at = now() WHERE order_id = $1`, [orderId])).rejects.toThrow(
      /orders_refunded_check/,
    );
    await expect(pool.query(`UPDATE orders SET status = 'refunded' WHERE order_id = $1`, [orderId])).rejects.toThrow(
      /orders_refunded_check/,
    );
  });

  it('refuses to roll back while a refunded order exists, then rolls back cleanly and applies again', async () => {
    await pool.query(`UPDATE orders SET status = 'refunded', refunded_at = now() WHERE order_id = $1`, [orderId]);
    for (let i = 0; i < MIGRATIONS_AFTER_FISCAL; i += 1) migrate('down', MIGRATION_SCHEMA);
    expect(() => {
      migrate('down', MIGRATION_SCHEMA);
    }).toThrow(/Refunded orders exist/);

    await pool.query(`DELETE FROM fiscal_receipts`);
    await pool.query(`UPDATE orders SET status = 'confirmed', refunded_at = NULL WHERE order_id = $1`, [orderId]);
    migrate('down', MIGRATION_SCHEMA);
    expect(await columns(pool, 'fiscal_receipts')).toEqual([]);
    expect(await columns(pool, 'orders')).not.toContain('refunded_at');
    migrate('up', MIGRATION_SCHEMA);
    expect(await columns(pool, 'orders')).toContain('refunded_at');
  });
});
