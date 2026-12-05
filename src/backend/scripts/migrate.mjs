// Applies (or with "down", rolls back) the SQL migrations in ./migrations to the schema in DB_SCHEMA (default b2b).
// Usage: npm run migrate [-- up|down]
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const backendDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const schema = process.env.DB_SCHEMA || 'b2b';
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) {
  process.stderr.write('DB_SCHEMA must be a lowercase SQL identifier\n');
  process.exit(1);
}
const direction = process.argv[2] ?? 'up';

const result = spawnSync(
  process.execPath,
  [
    join(backendDir, 'node_modules', 'node-pg-migrate', 'bin', 'node-pg-migrate.js'),
    direction,
    '--migrations-dir',
    join(backendDir, 'migrations'),
    '--schema',
    schema,
    '--create-schema',
  ],
  { cwd: backendDir, stdio: 'inherit', env: process.env },
);
process.exit(result.status ?? 1);
