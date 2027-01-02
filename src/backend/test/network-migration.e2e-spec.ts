import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Pool } from 'pg';
import { TEST_DB_SCHEMA } from './support/test-env';

const MIGRATION_SCHEMA = `${TEST_DB_SCHEMA}_netmig`;

function migrate(direction: 'up' | 'down', schema: string): void {
  const result = spawnSync(process.execPath, [join(__dirname, '..', 'scripts', 'migrate.mjs'), direction], {
    env: { ...process.env, DB_SCHEMA: schema },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`migrate ${direction} failed:\n${result.stdout}\n${result.stderr}`);
}

async function columnNames(pool: Pool, table: string): Promise<string[]> {
  const result = await pool.query<{ column_name: string }>(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2',
    [MIGRATION_SCHEMA, table],
  );
  return result.rows.map((row) => row.column_name);
}

/** PRD 7: the venue-network migration goes down and up again cleanly (the offline-redemptions migration of PRD 8 follows it). */
describe('Venue network migration', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    await pool.end();
  });

  it('adds networks and owner scope; down removes them; owner rows must fit the role check', async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE`);
    migrate('up', MIGRATION_SCHEMA);
    expect(await columnNames(pool, 'venues')).toContain('network_id');
    expect(await columnNames(pool, 'users')).toContain('network_id');
    expect(await columnNames(pool, 'refresh_tokens')).toContain('acting_venue_id');

    // An owner without a network, or with a venue, breaks the role check.
    await expect(
      pool.query(`INSERT INTO ${MIGRATION_SCHEMA}.users (login, display_name, password_hash, role) VALUES ('o', 'o', 'x', 'owner')`),
    ).rejects.toThrow(/users_role_scope_ck/);

    migrate('down', MIGRATION_SCHEMA); // draft-lot-delete
    migrate('down', MIGRATION_SCHEMA); // lot-regular-price
    migrate('down', MIGRATION_SCHEMA); // order-api-key
    migrate('down', MIGRATION_SCHEMA); // offline-redemptions (PRD 8)
    migrate('down', MIGRATION_SCHEMA);
    expect(await columnNames(pool, 'venues')).not.toContain('network_id');
    expect(await columnNames(pool, 'refresh_tokens')).not.toContain('acting_venue_id');
    migrate('up', MIGRATION_SCHEMA);
    expect(await columnNames(pool, 'users')).toContain('network_id');
  });
});
