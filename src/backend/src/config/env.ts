import { createPrivateKey, createPublicKey, KeyObject } from 'node:crypto';

export interface Env {
  PORT: number;
  DATABASE_URL: string;
  DB_SCHEMA: string;
  REDIS_URL: string;
  JWT_PRIVATE_KEY: string;
  JWT_PUBLIC_KEY: string;
  /** Server key K_qr: QR tokens are HMAC-SHA256 of the order id with it (design doc, section 2.3.3.3). */
  QR_TOKEN_SECRET: string;
}

const DEFAULT_PORT = 3000;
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
  };
}
