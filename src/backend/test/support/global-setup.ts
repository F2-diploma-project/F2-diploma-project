import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Client } from 'pg';
import { loadTestEnv, TEST_DB_SCHEMA } from './test-env';

/** Recreates the test schema from the migration files before the test run. */
export default async function globalSetup(): Promise<void> {
  loadTestEnv();
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS ${TEST_DB_SCHEMA} CASCADE`);
  } finally {
    await client.end();
  }

  const backendDir = join(__dirname, '..', '..');
  const result = spawnSync(
    process.execPath,
    [
      join(backendDir, 'node_modules', 'node-pg-migrate', 'bin', 'node-pg-migrate.js'),
      'up',
      '--migrations-dir',
      join(backendDir, 'migrations'),
      '--schema',
      TEST_DB_SCHEMA,
      '--create-schema',
    ],
    { cwd: backendDir, env: process.env, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`Test migrations failed:\n${result.stdout}\n${result.stderr}`);
  }
}
