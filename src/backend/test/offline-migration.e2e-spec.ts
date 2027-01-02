import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_offmig`;
const MIGRATIONS = join(__dirname, '..', 'migrations');

/** `down` rolls back the newest migration only; order-api-key, lot-regular-price and draft-lot-delete come after this one. */
function migrate(direction: 'up' | 'down', schema: string): void {
  const args = [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction];
  const result = spawnSync(process.execPath, args, { env: { ...process.env, DB_SCHEMA: schema }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

async function columnNames(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'redemption_log'",
    [MIGRATION_SCHEMA],
  );
  return result.rows.map((row) => row.column_name);
}

/** PRD 8: the offline-redemptions migration keeps old give-outs as they were (TC-12.13). */
describe('Offline redemptions migration', () => {
  let pool: Pool;
  const s = MIGRATION_SCHEMA;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await pool.end();
  });

  it('is followed only by the order-api-key, lot-regular-price and draft-lot-delete migrations', () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    expect(files.slice(-4)).toEqual([
      expect.stringMatching(/_offline-redemptions\.sql$/),
      expect.stringMatching(/_order-api-key\.sql$/),
      expect.stringMatching(/_lot-regular-price\.sql$/),
      expect.stringMatching(/_draft-lot-delete\.sql$/),
    ]);
  });

  it('fills received_at of old rows, keeps the log append-only, and down drops only the new columns', async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    migrate('up', s);
    migrate('down', s); // draft-lot-delete
    migrate('down', s); // lot-regular-price
    migrate('down', s); // order-api-key
    migrate('down', s);
    expect(await columnNames(pool)).not.toContain('received_at');

    // An old give-out, written before the migration.
    const venue = await pool.query<{ id: string }>(`INSERT INTO ${s}.venues (name, address, latitude, longitude) VALUES ('V', 'A', 50.45, 30.52) RETURNING id`);
    const venueId = venue.rows[0]?.id;
    const user = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.users (venue_id, login, display_name, password_hash, role) VALUES ($1, 'c', 'C', 'x', 'cashier') RETURNING id`,
      [venueId],
    );
    const lot = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to)
       VALUES ($1, 'L', 100, 1, now() - interval '1 hour', now() + interval '1 hour') RETURNING id`,
      [venueId],
    );
    const orderId = '00000000-0000-4000-8000-000000000001';
    await pool.query(
      `INSERT INTO ${s}.orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at, request_hash, confirmation_code, remaining_quantity, status)
       VALUES ($1, $2, $3, 1, 100, 'UAH', now(), '\\x00', 'ABC-234', 0, 'redeemed')`,
      [orderId, venueId, lot.rows[0]?.id],
    );
    const redeemedAt = new Date('2026-12-01T10:00:00Z');
    await pool.query(`INSERT INTO ${s}.redemption_log (order_id, cashier_id, redeemed_at) VALUES ($1, $2, $3)`, [orderId, user.rows[0]?.id, redeemedAt]);

    migrate('up', s);

    const row = await pool.query<{ received_at: Date; offline: boolean; client_action_id: string | null }>(
      `SELECT received_at, offline, client_action_id FROM ${s}.redemption_log WHERE order_id = $1`,
      [orderId],
    );
    expect(row.rows[0]).toEqual({ received_at: redeemedAt, offline: false, client_action_id: null });
    await expect(pool.query(`UPDATE ${s}.redemption_log SET late = true`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM ${s}.redemption_log`)).rejects.toThrow(/append-only/);

    const constraints = await pool.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = $1 AND conrelid = '${s}.redemption_log'::regclass`,
      [s],
    );
    const names = constraints.rows.map((r) => r.conname);
    expect(names).toEqual(expect.arrayContaining(['redemption_log_client_action_id_key', 'redemption_log_received_after_redeemed_ck']));

    migrate('down', s); // draft-lot-delete
    migrate('down', s); // lot-regular-price
    migrate('down', s); // order-api-key
    migrate('down', s);
    expect(await columnNames(pool)).toEqual(expect.not.arrayContaining(['received_at', 'offline', 'client_action_id']));
    expect((await pool.query(`SELECT count(*)::int AS n FROM ${s}.redemption_log`)).rows[0]).toEqual({ n: 1 });
  });
});
