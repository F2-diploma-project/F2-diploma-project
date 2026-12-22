import { createPrivateKey, createPublicKey, KeyObject } from 'node:crypto';

/** Object storage for shop-window photos (MinIO locally, any S3-compatible storage in production). */
export interface StorageEnv {
  S3_ENDPOINT: string;
  S3_REGION: string;
  S3_BUCKET: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
}

export interface Env extends StorageEnv {
  PORT: number;
  DATABASE_URL: string;
  DB_SCHEMA: string;
  REDIS_URL: string;
  JWT_PRIVATE_KEY: string;
  JWT_PUBLIC_KEY: string;
  /** Server key K_qr: QR tokens are HMAC-SHA256 of the order id with it (design doc, section 2.3.3.3). */
  QR_TOKEN_SECRET: string;
  /** Public address of this API, for links the B2C module hands to buyers (surprise pack photos, PRD 4.4). */
  PUBLIC_BASE_URL: string;
}

export const VISION_PROVIDERS = ['fake', 'gemini'] as const;
export type VisionProvider = (typeof VISION_PROVIDERS)[number];

/** The recognition Worker: no JWT keys, but storage and the Vision provider. */
export interface WorkerEnv extends StorageEnv {
  DATABASE_URL: string;
  DB_SCHEMA: string;
  REDIS_URL: string;
  VISION_PROVIDER: VisionProvider;
  /** Present only when VISION_PROVIDER is gemini. Never logged or put into error messages. */
  GEMINI_API_KEY: string | undefined;
  GEMINI_DAILY_LIMIT: number;
}

const DEFAULT_PORT = 3000;
const DEFAULT_S3_REGION = 'us-east-1';
const DEFAULT_VISION_PROVIDER: VisionProvider = 'fake';
const DEFAULT_GEMINI_DAILY_LIMIT = 400;
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const DEFAULT_SCHEMA = 'b2b';
const QR_SECRET_MIN_LENGTH = 32;
const SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

function requireString(raw: Record<string, unknown>, name: string): string {
  const value = raw[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Environment variable ${name} is required`);
  }
  return value;
}

function parsePort(value: unknown): number {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Environment variable PORT must be an integer between 1 and 65535');
  }
  return port;
}

function parseSchema(value: unknown): string {
  if (value === undefined || value === '') return DEFAULT_SCHEMA;
  if (typeof value !== 'string' || !SCHEMA_PATTERN.test(value)) {
    throw new Error('Environment variable DB_SCHEMA must be a lowercase SQL identifier');
  }
  return value;
}

/** A one-line .env value may carry the PEM line breaks as literal "\n". */
function readPem(raw: Record<string, unknown>, name: string): string {
  return requireString(raw, name).replace(/\\n/g, '\n');
}

function parseQrSecret(raw: Record<string, unknown>): string {
  const secret = requireString(raw, 'QR_TOKEN_SECRET');
  if (secret.length < QR_SECRET_MIN_LENGTH) {
    throw new Error(`Environment variable QR_TOKEN_SECRET must be at least ${String(QR_SECRET_MIN_LENGTH)} characters`);
  }
  return secret;
}

function parseKey(name: string, pem: string, parse: (pem: string) => KeyObject): KeyObject {
  try {
    const key = parse(pem);
    if (key.asymmetricKeyType !== 'rsa') throw new Error('not RSA');
    return key;
  } catch {
    throw new Error(`Environment variable ${name} must be an RSA key in PEM format`);
  }
}

function parseEndpoint(raw: Record<string, unknown>): string {
  const value = requireString(raw, 'S3_ENDPOINT');
  if (!URL.canParse(value) || !['http:', 'https:'].includes(new URL(value).protocol)) {
    throw new Error('Environment variable S3_ENDPOINT must be an http(s) URL');
  }
  return value;
}

function parseBucket(raw: Record<string, unknown>): string {
  const value = requireString(raw, 'S3_BUCKET');
  if (!BUCKET_PATTERN.test(value)) {
    throw new Error('Environment variable S3_BUCKET must be a valid S3 bucket name');
  }
  return value;
}

function readStorageEnv(raw: Record<string, unknown>): StorageEnv {
  const region = raw.S3_REGION;
  return {
    S3_ENDPOINT: parseEndpoint(raw),
    S3_REGION: typeof region === 'string' && region.trim() !== '' ? region : DEFAULT_S3_REGION,
    S3_BUCKET: parseBucket(raw),
    S3_ACCESS_KEY_ID: requireString(raw, 'S3_ACCESS_KEY_ID'),
    S3_SECRET_ACCESS_KEY: requireString(raw, 'S3_SECRET_ACCESS_KEY'),
  };
}

function isVisionProvider(value: unknown): value is VisionProvider {
  return VISION_PROVIDERS.some((provider) => provider === value);
}

function parseVisionProvider(value: unknown): VisionProvider {
  if (value === undefined || value === '') return DEFAULT_VISION_PROVIDER;
  if (!isVisionProvider(value)) {
    throw new Error(`Environment variable VISION_PROVIDER must be one of: ${VISION_PROVIDERS.join(', ')}`);
  }
  return value;
}

function parseDailyLimit(value: unknown): number {
  if (value === undefined || value === '') return DEFAULT_GEMINI_DAILY_LIMIT;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error('Environment variable GEMINI_DAILY_LIMIT must be an integer of at least 1');
  }
  return limit;
}

function parsePublicBaseUrl(raw: Record<string, unknown>): string {
  const value = requireString(raw, 'PUBLIC_BASE_URL');
  let url: URL | null;
  try {
    url = new URL(value);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || value.endsWith('/')) {
    throw new Error('Environment variable PUBLIC_BASE_URL must be an absolute http(s) URL without a trailing slash');
  }
  return value;
}

/** The database part of the environment, for command-line tools that do not sign tokens. */
export function readDatabaseEnv(raw: Record<string, unknown>): Pick<Env, 'DATABASE_URL' | 'DB_SCHEMA'> {
  return { DATABASE_URL: requireString(raw, 'DATABASE_URL'), DB_SCHEMA: parseSchema(raw.DB_SCHEMA) };
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const privatePem = readPem(raw, 'JWT_PRIVATE_KEY');
  const publicPem = readPem(raw, 'JWT_PUBLIC_KEY');
  const privateKey = parseKey('JWT_PRIVATE_KEY', privatePem, createPrivateKey);
  const publicKey = parseKey('JWT_PUBLIC_KEY', publicPem, createPublicKey);
  const derivedPublic = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  if (!derivedPublic.equals(publicKey.export({ type: 'spki', format: 'der' }))) {
    throw new Error('Environment variable JWT_PUBLIC_KEY does not match JWT_PRIVATE_KEY');
  }

  return {
    PORT: parsePort(raw.PORT),
    DATABASE_URL: requireString(raw, 'DATABASE_URL'),
    DB_SCHEMA: parseSchema(raw.DB_SCHEMA),
    REDIS_URL: requireString(raw, 'REDIS_URL'),
    JWT_PRIVATE_KEY: privatePem,
    JWT_PUBLIC_KEY: publicPem,
    QR_TOKEN_SECRET: parseQrSecret(raw),
    PUBLIC_BASE_URL: parsePublicBaseUrl(raw),
    ...readStorageEnv(raw),
  };
}

/**
 * Validates the environment of the recognition Worker.
 * VISION_PROVIDER=gemini without a key stops the Worker: there is no silent fallback to the fake provider.
 */
export function validateWorkerEnv(raw: Record<string, unknown>): WorkerEnv {
  const provider = parseVisionProvider(raw.VISION_PROVIDER);
  const geminiDailyLimit = parseDailyLimit(raw.GEMINI_DAILY_LIMIT);
  return {
    ...readDatabaseEnv(raw),
    REDIS_URL: requireString(raw, 'REDIS_URL'),
    ...readStorageEnv(raw),
    VISION_PROVIDER: provider,
    GEMINI_API_KEY: provider === 'gemini' ? requireString(raw, 'GEMINI_API_KEY') : undefined,
    GEMINI_DAILY_LIMIT: geminiDailyLimit,
  };
}
