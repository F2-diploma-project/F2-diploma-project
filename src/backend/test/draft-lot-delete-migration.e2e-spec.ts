import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_dldmig`;
const MIGRATIONS = join(__dirname, '..', 'migrations');

/** `down` rolls back the newest migration only. */
function migrate(direction: 'up' | 'down', schema: string): void {
  const args = [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction];
  const result = spawnSync(process.execPath, args, { env: { ...process.env, DB_SCHEMA: schema }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

/** Deleting a draft lot (Maria, 2026-12-31): a recognised item loses only its link to the deleted lot. */
describe('Draft lot delete migration', () => {
  let pool: Pool;
  const s = MIGRATION_SCHEMA;
  const onDelete = async (): Promise<string | undefined> =>
    (
      await pool.query<{ action: string }>(
        `SELECT c.confdeltype AS action FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = $1 AND c.conname = 'recognition_items_lot_fkey'`,
        [s],
      )
    ).rows[0]?.action;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    migrate('up', s);
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await pool.end();
  });

  it('is the newest migration', () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toMatch(/_draft-lot-delete\.sql$/);
  });

  it('clears the lot link of a recognised item when its lot is deleted; down restores the blocking key', async () => {
    expect(await onDelete()).toBe('n');
    const venue = await pool.query<{ id: string }>(`INSERT INTO ${s}.venues (name, address, latitude, longitude) VALUES ('V', 'A', 50.45, 30.52) RETURNING id`);
    const venueId = venue.rows[0]?.id;
    const user = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.users (venue_id, login, display_name, password_hash, role) VALUES ($1, 'c', 'C', 'x', 'cashier') RETURNING id`,
      [venueId],
    );
    const job = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.recognition_jobs (venue_id, created_by, image_key) VALUES ($1, $2, 'k.jpg') RETURNING id`,
      [venueId, user.rows[0]?.id],
    );
    const lot = await pool.query<{ id: string }>(
      `INSERT INTO ${s}.lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to)
       VALUES ($1, 'L', 100, 1, now(), now() + interval '1 hour') RETURNING id`,
      [venueId],
    );
    await pool.query(
      `INSERT INTO ${s}.recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, lot_id)
       VALUES ($1, $2, 1, 'L', 1, 0.9, 'auto_accepted', $3)`,
      [job.rows[0]?.id, venueId, lot.rows[0]?.id],
    );

    await pool.query(`DELETE FROM ${s}.lots WHERE id = $1`, [lot.rows[0]?.id]);
    const item = await pool.query<{ lot_id: string | null; venue_id: string }>(`SELECT lot_id, venue_id FROM ${s}.recognition_items`);
    expect(item.rows).toEqual([{ lot_id: null, venue_id: venueId }]);

    migrate('down', s);
    expect(await onDelete()).toBe('a');
    migrate('up', s);
    expect(await onDelete()).toBe('n');
  });
});
