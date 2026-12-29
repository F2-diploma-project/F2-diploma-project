import { createPrivateKey, createPublicKey, KeyObject } from 'node:crypto';

/** Object storage for shop-window photos (MinIO locally, any S3-compatible storage in production). */
export interface StorageEnv {
  S3_ENDPOINT: string;
  S3_REGION: string;
  S3_BUCKET: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
}

/** POS integration settings shared by the API (encrypts the token) and the Worker (decrypts it to import). */
export interface PosEnv {
  /** Base64 of exactly 32 bytes (AES-256-GCM key of POS tokens). Never logged or put into error messages. */
  POS_TOKEN_ENCRYPTION_KEY: string;
  /** Poster API base; undefined means https://joinposter.com/api. Only from the environment, never from users. */
  POSTER_API_BASE_URL: string | undefined;
}

/** Fiscal receipts through a ПРРО (PRD 6), shared by the API and the Worker. */
export interface FiscalEnv {
  /** The switch of the whole module (FR-FIS-17); off unless exactly `true`. */
  FISCAL_RECEIPTS_ENABLED: boolean;
  /** `checkbox` calls Checkbox; `fake` (default) never leaves the process, for tests, CI and offline demos. */
  FISCAL_PROVIDER: FiscalProviderName;
  /** Checkbox API base without a trailing slash. Only from the environment, never from users. */
  CHECKBOX_API_URL: string;
  /** Base64 of exactly 32 bytes; required when the module is on and never the POS key. Never logged. */
  FISCAL_KEY_ENCRYPTION_KEY: string | undefined;
}

export const FISCAL_PROVIDERS = ['checkbox', 'fake'] as const;
export type FiscalProviderName = (typeof FISCAL_PROVIDERS)[number];

export interface Env extends StorageEnv, PosEnv, FiscalEnv {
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
  /** Secret of the Poster application for webhook signatures; undefined turns the webhook off. API only. */
  POSTER_APPLICATION_SECRET: string | undefined;
}

export const VISION_PROVIDERS = ['fake', 'gemini'] as const;
export type VisionProvider = (typeof VISION_PROVIDERS)[number];

/** The recognition Worker: no JWT keys, but storage and the Vision provider. */
export interface WorkerEnv extends StorageEnv, PosEnv, FiscalEnv {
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
const POS_KEY_BYTES = 32;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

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

/** The key must decode to exactly 32 bytes; the message never contains the value. */
function parsePosKey(raw: Record<string, unknown>): string {
  const value = requireString(raw, 'POS_TOKEN_ENCRYPTION_KEY').trim();
  const bytes = BASE64_PATTERN.test(value) ? Buffer.from(value, 'base64') : Buffer.alloc(0);
  if (bytes.length !== POS_KEY_BYTES || bytes.toString('base64') !== value) {
    throw new Error(`Environment variable POS_TOKEN_ENCRYPTION_KEY must be base64 of exactly ${String(POS_KEY_BYTES)} bytes`);
  }
  return value;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function parsePosterBaseUrl(value: unknown): string | undefined {
  const url = optionalString(value);
  if (url !== undefined && (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol))) {
    throw new Error('Environment variable POSTER_API_BASE_URL must be an http(s) URL');
  }
  return url;
}

function readPosEnv(raw: Record<string, unknown>): PosEnv {
  return {
    POS_TOKEN_ENCRYPTION_KEY: parsePosKey(raw),
    POSTER_API_BASE_URL: parsePosterBaseUrl(raw.POSTER_API_BASE_URL),
  };
}

const DEFAULT_CHECKBOX_API_URL = 'https://api.checkbox.ua';

function parseFiscalEnabled(value: unknown): boolean {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error('Environment variable FISCAL_RECEIPTS_ENABLED must be true or false');
}

function parseFiscalProvider(value: unknown): FiscalProviderName {
  if (value === undefined || value === '') return 'fake';
  const found = FISCAL_PROVIDERS.find((name) => name === value);
  if (found === undefined) throw new Error(`Environment variable FISCAL_PROVIDER must be one of: ${FISCAL_PROVIDERS.join(', ')}`);
  return found;
}

function parseCheckboxUrl(value: unknown): string {
  const url = optionalString(value) ?? DEFAULT_CHECKBOX_API_URL;
  if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol)) {
    throw new Error('Environment variable CHECKBOX_API_URL must be an http(s) URL');
  }
  return url.replace(/\/+$/, '');
}

/** The key must decode to exactly 32 bytes and differ from the POS key; the message never contains the value. */
function parseFiscalKey(raw: Record<string, unknown>, enabled: boolean, posKey: string): string | undefined {
  const value = optionalString(raw.FISCAL_KEY_ENCRYPTION_KEY)?.trim();
  if (value === undefined) {
    if (enabled) throw new Error('Environment variable FISCAL_KEY_ENCRYPTION_KEY is required when FISCAL_RECEIPTS_ENABLED is true');
    return undefined;
  }
  const bytes = BASE64_PATTERN.test(value) ? Buffer.from(value, 'base64') : Buffer.alloc(0);
  if (bytes.length !== POS_KEY_BYTES || bytes.toString('base64') !== value) {
    throw new Error(`Environment variable FISCAL_KEY_ENCRYPTION_KEY must be base64 of exactly ${String(POS_KEY_BYTES)} bytes`);
  }
  if (value === posKey) throw new Error('Environment variable FISCAL_KEY_ENCRYPTION_KEY must differ from POS_TOKEN_ENCRYPTION_KEY');
  return value;
}

function readFiscalEnv(raw: Record<string, unknown>, posKey: string): FiscalEnv {
  const enabled = parseFiscalEnabled(raw.FISCAL_RECEIPTS_ENABLED);
  return {
    FISCAL_RECEIPTS_ENABLED: enabled,
    FISCAL_PROVIDER: parseFiscalProvider(raw.FISCAL_PROVIDER),
    CHECKBOX_API_URL: parseCheckboxUrl(raw.CHECKBOX_API_URL),
    FISCAL_KEY_ENCRYPTION_KEY: parseFiscalKey(raw, enabled, posKey),
  };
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
    ...readPosEnv(raw),
    POSTER_APPLICATION_SECRET: optionalString(raw.POSTER_APPLICATION_SECRET),
    ...readFiscalEnv(raw, parsePosKey(raw)),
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
    ...readPosEnv(raw),
    ...readFiscalEnv(raw, parsePosKey(raw)),
    VISION_PROVIDER: provider,
    GEMINI_API_KEY: provider === 'gemini' ? requireString(raw, 'GEMINI_API_KEY') : undefined,
    GEMINI_DAILY_LIMIT: geminiDailyLimit,
  };
}

/**
 * B2B_IGNORE_ENV_FILE=1 stops ConfigModule from reading src/backend/.env. The tests set it (test/support/test-env.ts):
 * they read .env themselves and then fix every value they rely on, so a developer's local .env (for example an empty
 * POSTER_APPLICATION_SECRET) can never change what the app under test sees.
 */
export function ignoreEnvFile(): boolean {
  return process.env.B2B_IGNORE_ENV_FILE === '1';
}
