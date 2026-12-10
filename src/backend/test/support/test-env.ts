import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const TEST_DB_SCHEMA = 'b2b_test';
const TEST_REDIS_DB = 15;

/**
 * Points the app at an isolated test schema and Redis database.
 * Values come from the environment (CI) or src/backend/.env (local), with docker-compose defaults.
 * JWT keys and the QR token secret are always fresh test values, so local runs behave exactly like CI (which has no keys).
 * This runs before any app module is imported, because the config is validated on import.
 */
export function loadTestEnv(): void {
  const envFile = join(__dirname, '..', '..', '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  process.env.DATABASE_URL ??= 'postgres://b2b:b2b@localhost:5432/b2b';
  const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redisUrl.pathname = `/${String(TEST_REDIS_DB)}`;
  process.env.REDIS_URL = redisUrl.toString();
  process.env.DB_SCHEMA = TEST_DB_SCHEMA;

  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  process.env.JWT_PRIVATE_KEY = privateKey;
  process.env.JWT_PUBLIC_KEY = publicKey;
  process.env.QR_TOKEN_SECRET = randomBytes(32).toString('base64url');
}
