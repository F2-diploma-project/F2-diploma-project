import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE_REDIS_DB = 15;

/**
 * TEST_ISOLATION=n (1-9) lets several test runs share one PostgreSQL, Redis and MinIO:
 * run n gets schema b2b_test_n, Redis database 15-n and bucket b2b-test-n.
 * It must come from the shell, not from .env, because the schema name is fixed when this module is imported.
 */
function readIsolation(): number | undefined {
  const value = process.env.TEST_ISOLATION;
  if (value === undefined || value === '') return undefined;
  if (!/^[1-9]$/.test(value)) throw new Error('TEST_ISOLATION must be a digit from 1 to 9');
  return Number(value);
}

const isolation = readIsolation();
const suffix = (separator: string): string => (isolation === undefined ? '' : `${separator}${String(isolation)}`);

export const TEST_DB_SCHEMA = `b2b_test${suffix('_')}`;
export const TEST_S3_BUCKET = `b2b-test${suffix('-')}`;
const TEST_REDIS_DB = BASE_REDIS_DB - (isolation ?? 0);
/** The in-process fake Poster (test/support/fake-poster.ts) listens here; one port per isolated run. */
export const FAKE_POSTER_PORT = 18700 + (isolation ?? 0);

/**
 * Points the app at an isolated test schema, Redis database and storage bucket.
 * Values come from the environment (CI) or src/backend/.env (local), with docker-compose defaults.
 * JWT keys and the QR token secret are always fresh test values, so local runs behave exactly like CI (which has no keys).
 * Tests never call a real Vision API: the provider is forced to the fake one and the Gemini key is removed.
 * This runs before any app module is imported, because the config is validated on import.
 */
export function loadTestEnv(): void {
  const envFile = join(__dirname, '..', '..', '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  // The app must see only the values below, not ConfigModule's own read of the developer's .env.
  process.env.B2B_IGNORE_ENV_FILE = '1';

  process.env.DATABASE_URL ??= 'postgres://b2b:b2b@localhost:5432/b2b';
  const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redisUrl.pathname = `/${String(TEST_REDIS_DB)}`;
  process.env.REDIS_URL = redisUrl.toString();
  process.env.DB_SCHEMA = TEST_DB_SCHEMA;

  process.env.S3_ENDPOINT ??= 'http://localhost:9000';
  process.env.S3_REGION ??= 'us-east-1';
  process.env.S3_ACCESS_KEY_ID ??= 'b2b-minio';
  process.env.S3_SECRET_ACCESS_KEY ??= 'b2b-minio-secret';
  process.env.S3_BUCKET = TEST_S3_BUCKET;
  process.env.PUBLIC_BASE_URL ??= 'http://localhost:3000';

  process.env.VISION_PROVIDER = 'fake';
  delete process.env.GEMINI_API_KEY;

  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  process.env.JWT_PRIVATE_KEY = privateKey;
  process.env.JWT_PUBLIC_KEY = publicKey;
  process.env.QR_TOKEN_SECRET = randomBytes(32).toString('base64url');

  // POS: a fresh token-encryption key per run; Poster calls go to the fake server, never to joinposter.com.
  process.env.POS_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.POSTER_API_BASE_URL = `http://127.0.0.1:${String(FAKE_POSTER_PORT)}/api`;
  // Unset by default (webhooks answer 404); the webhook tests set their own secret. A value in .env never leaks in.
  delete process.env.POSTER_APPLICATION_SECRET;

  // Fiscal receipts: the module is on with the fake provider, so no test ever calls a real ПРРО (Checkbox).
  process.env.FISCAL_RECEIPTS_ENABLED = 'true';
  process.env.FISCAL_PROVIDER = 'fake';
  process.env.FISCAL_KEY_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.CHECKBOX_API_URL = 'https://checkbox.test.invalid';
}
