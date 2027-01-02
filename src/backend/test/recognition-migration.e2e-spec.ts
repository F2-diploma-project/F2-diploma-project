import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';
import { createTestApp, TestApp } from './support/test-app';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_recmig`;
const RECOGNITION_TABLES = ['category_pairs', 'recognition_items', 'recognition_jobs'];
const RECOGNITION_TYPES = ['item_review_status', 'job_error_code', 'job_status'];
const MIGRATIONS_AFTER_RECOGNITION = 10;

function migrate(direction: 'up' | 'down', schema: string): void {
  const result = spawnSync(process.execPath, [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction], {
    env: { ...process.env, DB_SCHEMA: schema },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

async function names(pool: Pool, schema: string, kind: 'tables' | 'types'): Promise<string[]> {
  const sql =
    kind === 'tables'
      ? `SELECT table_name AS n FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1`
      : `SELECT t.typname AS n FROM pg_type t JOIN pg_namespace s ON s.oid = t.typnamespace
         WHERE s.nspname = $1 AND t.typtype = 'e' ORDER BY 1`;
  const result = await pool.query<{ n: string }>(sql, [schema]);
  return result.rows.map((row) => row.n);
}

describe('Recognition migration', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    await pool.end();
  });

  it('creates three tables and three types, with DAILY_LIMIT_REACHED, and down removes them all', async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    migrate('up', MIGRATION_SCHEMA);

    const tables = await names(pool, MIGRATION_SCHEMA, 'tables');
    const types = await names(pool, MIGRATION_SCHEMA, 'types');
    expect(tables).toEqual(expect.arrayContaining(RECOGNITION_TABLES));
    expect(types).toEqual(expect.arrayContaining(RECOGNITION_TYPES));
    const enumValues = await pool.query<{ v: string }>(
      `SELECT e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
       JOIN pg_namespace s ON s.oid = t.typnamespace
       WHERE s.nspname = $1 AND t.typname = 'job_error_code'`,
      [MIGRATION_SCHEMA],
    );
    expect(enumValues.rows.map((r) => r.v)).toContain('DAILY_LIMIT_REACHED');

    // Later migrations are rolled back first (newest first); the platform-operator and surprise-lot ones follow recognition.
    for (let i = 0; i < MIGRATIONS_AFTER_RECOGNITION; i += 1) migrate('down', MIGRATION_SCHEMA);
    migrate('down', MIGRATION_SCHEMA);

    const tablesAfter = await names(pool, MIGRATION_SCHEMA, 'tables');
    const typesAfter = await names(pool, MIGRATION_SCHEMA, 'types');
    for (const table of RECOGNITION_TABLES) expect(tablesAfter).not.toContain(table);
    for (const type of RECOGNITION_TYPES) expect(typesAfter).not.toContain(type);
    expect(tablesAfter).toContain('lots');

    migrate('up', MIGRATION_SCHEMA);
    expect(await names(pool, MIGRATION_SCHEMA, 'tables')).toEqual(expect.arrayContaining(RECOGNITION_TABLES));
  });

  describe('constraints', () => {
    let t: TestApp;
    let venueId: string;
    let userId: string;

    beforeAll(async () => {
      t = await createTestApp();
    });

    afterAll(async () => {
      await t.close();
    });

    beforeEach(async () => {
      await t.reset();
      venueId = await t.createVenue();
      userId = await t.createStaff({ venueId, login: 'cashier.one', role: 'cashier' });
    });

    async function insertJob(overrides: { status?: string; errorCode?: string | null; attempts?: number } = {}): Promise<string> {
      const result = await t.pool.query<{ id: string }>(
        `INSERT INTO recognition_jobs (venue_id, created_by, image_key, status, error_code, attempts)
         VALUES ($1, $2, 'venues/x/jobs/y.jpg', $3, $4, $5) RETURNING id`,
        [venueId, userId, overrides.status ?? 'queued', overrides.errorCode ?? null, overrides.attempts ?? 0],
      );
      return result.rows[0]?.id ?? '';
    }

    async function insertItem(jobId: string, position: number, extra: { lotId?: string | null } = {}): Promise<void> {
      await t.pool.query(
        `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, lot_id)
         VALUES ($1, $2, $3, 'Круасан', 2, 0.91, 'auto_accepted', $4)`,
        [jobId, venueId, position, extra.lotId ?? null],
      );
    }

    async function insertLot(): Promise<string> {
      const result = await t.pool.query<{ id: string }>(
        `INSERT INTO lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to)
         VALUES ($1, 'Лот', 1000, 1, now(), now() + interval '1 hour') RETURNING id`,
        [venueId],
      );
      return result.rows[0]?.id ?? '';
    }

    it('rejects a duplicate (job_id, position) with a unique violation', async () => {
      const jobId = await insertJob();
      await insertItem(jobId, 1);
      await expect(insertItem(jobId, 1)).rejects.toMatchObject({ code: '23505' });
      await insertItem(jobId, 2);
    });

    it('rejects a second item pointing to the same lot', async () => {
      const jobId = await insertJob();
      const lotId = await insertLot();
      await insertItem(jobId, 1, { lotId });
      await expect(insertItem(jobId, 2, { lotId })).rejects.toMatchObject({ code: '23505' });
    });

    it('rejects position 0', async () => {
      const jobId = await insertJob();
      await expect(insertItem(jobId, 0)).rejects.toMatchObject({ code: '23514' });
    });

    it('allows failed only together with an error code', async () => {
      await expect(insertJob({ status: 'failed', errorCode: null })).rejects.toMatchObject({ code: '23514' });
      await expect(insertJob({ status: 'queued', errorCode: 'IMAGE_MISSING' })).rejects.toMatchObject({ code: '23514' });
      await insertJob({ status: 'failed', errorCode: 'DAILY_LIMIT_REACHED' });
    });

    it('keeps attempts within 0..4', async () => {
      await insertJob({ attempts: 4 });
      await expect(insertJob({ attempts: 5 })).rejects.toMatchObject({ code: '23514' });
      await expect(insertJob({ attempts: -1 })).rejects.toMatchObject({ code: '23514' });
    });

    it('sets menu_item_id to NULL, keeping the item, when the menu item is deleted', async () => {
      const jobId = await insertJob();
      const category = await t.pool.query<{ id: string }>(
        `INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id`,
        [venueId],
      );
      const menuItem = await t.pool.query<{ id: string }>(
        `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, 'Круасан', 9500) RETURNING id`,
        [venueId, category.rows[0]?.id],
      );
      await t.pool.query(
        `INSERT INTO recognition_items (job_id, venue_id, position, name, quantity, confidence, review_status, menu_item_id)
         VALUES ($1, $2, 1, 'Круасан', 1, 0.9, 'auto_accepted', $3)`,
        [jobId, venueId, menuItem.rows[0]?.id],
      );

      await t.pool.query('DELETE FROM menu_items WHERE id = $1', [menuItem.rows[0]?.id]);

      const row = await t.pool.query<{ menu_item_id: string | null; venue_id: string }>(
        'SELECT menu_item_id, venue_id FROM recognition_items WHERE job_id = $1',
        [jobId],
      );
      expect(row.rows[0]).toEqual({ menu_item_id: null, venue_id: venueId });
    });

    it('requires category_a_id < category_b_id and cascades on category delete', async () => {
      const ids: string[] = [];
      for (const name of ['А', 'Б']) {
        const r = await t.pool.query<{ id: string }>(`INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id`, [venueId, name]);
        ids.push(r.rows[0]?.id ?? '');
      }
      const [low, high] = [...ids].sort() as [string, string];
      await expect(
        t.pool.query('INSERT INTO category_pairs (venue_id, category_a_id, category_b_id) VALUES ($1, $2, $3)', [venueId, high, low]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        t.pool.query('INSERT INTO category_pairs (venue_id, category_a_id, category_b_id) VALUES ($1, $2, $2)', [venueId, low]),
      ).rejects.toMatchObject({ code: '23514' });
      await t.pool.query('INSERT INTO category_pairs (venue_id, category_a_id, category_b_id) VALUES ($1, $2, $3)', [venueId, low, high]);
      await expect(
        t.pool.query('INSERT INTO category_pairs (venue_id, category_a_id, category_b_id) VALUES ($1, $2, $3)', [venueId, low, high]),
      ).rejects.toMatchObject({ code: '23505' });

      await t.pool.query('DELETE FROM categories WHERE id = $1', [low]);
      const left = await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM category_pairs');
      expect(left.rows[0]?.n).toBe('0');
    });
  });
});
