import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_opmig`;
/** Migrations newer than the platform-operator one, rolled back first (newest first): venue network, fiscal receipts, closing discount, surprise lots, POS integration. */
const MIGRATIONS_AFTER_PLATFORM = 5;

function migrate(direction: 'up' | 'down', schema: string): void {
  const result = spawnSync(process.execPath, [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction], {
    env: { ...process.env, DB_SCHEMA: schema },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

async function columns(pool: Pool, table: string): Promise<{ column_name: string; is_nullable: string }[]> {
  const result = await pool.query<{ column_name: string; is_nullable: string }>(
    'SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2',
    [MIGRATION_SCHEMA, table],
  );
  return result.rows;
}

describe('Platform operator migration', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    await pool.end();
  });

  it('makes venue_id optional and adds suspended_at; down restores the previous shape', async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    migrate('up', MIGRATION_SCHEMA);
    expect(await columns(pool, 'users')).toContainEqual({ column_name: 'venue_id', is_nullable: 'YES' });
    expect((await columns(pool, 'venues')).map((c) => c.column_name)).toContain('suspended_at');

    for (let i = 0; i < MIGRATIONS_AFTER_PLATFORM; i += 1) migrate('down', MIGRATION_SCHEMA);
    migrate('down', MIGRATION_SCHEMA);
    expect(await columns(pool, 'users')).toContainEqual({ column_name: 'venue_id', is_nullable: 'NO' });
    expect((await columns(pool, 'venues')).map((c) => c.column_name)).not.toContain('suspended_at');

    migrate('up', MIGRATION_SCHEMA);
    expect((await columns(pool, 'venues')).map((c) => c.column_name)).toContain('suspended_at');
  });
});
