import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_regmig`;
const MIGRATIONS = join(__dirname, '..', 'migrations');

/** `down` rolls back the newest migration only. */
function migrate(direction: 'up' | 'down', schema: string): void {
  const args = [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction];
  const result = spawnSync(process.execPath, args, { env: { ...process.env, DB_SCHEMA: schema }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

/** «Звичайна ціна» of a lot outside the menu (audit В1): a new nullable column, old lots untouched. */
describe('Lot regular price migration', () => {
  let pool: Pool;
  const s = MIGRATION_SCHEMA;
  const hasColumn = async (): Promise<boolean> =>
    ((
      await pool.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'lots' AND column_name = 'regular_price_minor'",
        [s],
      )
    ).rowCount ?? 0) > 0;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    migrate('up', s);
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await pool.end();
  });

  it('is followed only by the draft-lot-delete migration', () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    expect(files.slice(-2)).toEqual([expect.stringMatching(/_lot-regular-price\.sql$/), expect.stringMatching(/_draft-lot-delete\.sql$/)]);
  });

  it('keeps old lots without a regular price, refuses a non-positive one, and down drops the column', async () => {
    const venue = await pool.query<{ id: string }>(`INSERT INTO ${s}.venues (name, address, latitude, longitude) VALUES ('V', 'A', 50.45, 30.52) RETURNING id`);
    migrate('down', s); // draft-lot-delete
    migrate('down', s);
    const lot = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to)
       VALUES ($1, 'L', 100, 1, now() - interval '1 hour', now() + interval '1 hour') RETURNING id`,
      [venue.rows[0]?.id],
    );
    migrate('up', s);
    const row = await pool.query<{ regular_price_minor: number | null }>(`SELECT regular_price_minor FROM ${s}.lots WHERE id = $1`, [lot.rows[0]?.id]);
    expect(row.rows[0]?.regular_price_minor).toBeNull();
    await expect(pool.query(`UPDATE ${s}.lots SET regular_price_minor = 0 WHERE id = $1`, [lot.rows[0]?.id])).rejects.toThrow(/lots_regular_price_check/);

    migrate('down', s); // draft-lot-delete
    migrate('down', s);
    expect(await hasColumn()).toBe(false);
    migrate('up', s);
    expect(await hasColumn()).toBe(true);
  });
});
