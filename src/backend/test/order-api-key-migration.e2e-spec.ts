import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_keymig`;
const MIGRATIONS = join(__dirname, '..', 'migrations');

/** `down` rolls back the newest migration only; lot-regular-price and draft-lot-delete come after this one. */
function migrate(direction: 'up' | 'down', schema: string): void {
  const args = [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction];
  const result = spawnSync(process.execPath, args, { env: { ...process.env, DB_SCHEMA: schema }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

/** Orders bound to the B2C key that created them: old orders get the only key there was, or none. */
describe('Order API key migration', () => {
  let pool: Pool;
  const s = MIGRATION_SCHEMA;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await pool.end();
  });

  beforeEach(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    migrate('up', s);
    migrate('down', s); // draft-lot-delete
    migrate('down', s); // lot-regular-price
    migrate('down', s);
  });

  it('is followed only by the lot-regular-price and draft-lot-delete migrations', () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    expect(files.slice(-3)).toEqual([
      expect.stringMatching(/_order-api-key\.sql$/),
      expect.stringMatching(/_lot-regular-price\.sql$/),
      expect.stringMatching(/_draft-lot-delete\.sql$/),
    ]);
  });

  async function oldOrder(): Promise<string> {
    const venue = await pool.query<{ id: string }>(`INSERT INTO ${s}.venues (name, address, latitude, longitude) VALUES ('V', 'A', 50.45, 30.52) RETURNING id`);
    const venueId = venue.rows[0]?.id;
    const lot = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to)
       VALUES ($1, 'L', 100, 1, now() - interval '1 hour', now() + interval '1 hour') RETURNING id`,
      [venueId],
    );
    const orderId = '00000000-0000-4000-8000-000000000001';
    await pool.query(
      `INSERT INTO ${s}.orders (order_id, venue_id, lot_id, quantity, unit_price_minor, currency, purchased_at, request_hash, confirmation_code, remaining_quantity)
       VALUES ($1, $2, $3, 1, 100, 'UAH', now(), '\\x00', 'ABC-234', 0)`,
      [orderId, venueId, lot.rows[0]?.id],
    );
    return orderId;
  }

  const keyOf = async (orderId: string) =>
    (await pool.query<{ api_key_id: string | null }>(`SELECT api_key_id FROM ${s}.orders WHERE order_id = $1`, [orderId])).rows[0]?.api_key_id;

  it('gives old orders the only key there was', async () => {
    const key = await pool.query<{ id: string }>(`INSERT INTO ${s}.api_keys (name, key_hash) VALUES ('b2c', '\\x01') RETURNING id`);
    const orderId = await oldOrder();

    migrate('up', s);

    expect(await keyOf(orderId)).toBe(key.rows[0]?.id);
  });

  it('leaves old orders without a key when there were several keys, and down drops the column', async () => {
    await pool.query(`INSERT INTO ${s}.api_keys (name, key_hash) VALUES ('a', '\\x01'), ('b', '\\x02')`);
    const orderId = await oldOrder();

    migrate('up', s);
    expect(await keyOf(orderId)).toBeNull();
    await expect(
      pool.query(`UPDATE ${s}.orders SET api_key_id = '00000000-0000-4000-8000-0000000000ff' WHERE order_id = $1`, [orderId]),
    ).rejects.toThrow(/foreign key/);

    migrate('down', s); // draft-lot-delete
    migrate('down', s); // lot-regular-price
    migrate('down', s);
    const columns = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'orders' AND column_name = 'api_key_id'",
      [s],
    );
    expect(columns.rowCount).toBe(0);
  });
});
