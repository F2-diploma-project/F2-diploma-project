import { generateKeyPairSync } from 'node:crypto';
import { validateEnv } from './env';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const valid = {
  DATABASE_URL: 'postgres://b2b:b2b@localhost:5432/b2b',
  REDIS_URL: 'redis://localhost:6379',
  JWT_PRIVATE_KEY: privateKey,
  JWT_PUBLIC_KEY: publicKey,
  QR_TOKEN_SECRET: 'q'.repeat(32),
};

describe('validateEnv', () => {
  it('accepts valid variables and applies defaults for PORT and DB_SCHEMA', () => {
    expect(validateEnv(valid)).toEqual({ ...valid, PORT: 3000, DB_SCHEMA: 'b2b' });
  });

  it('rejects a QR token secret shorter than 32 characters', () => {
    expect(() => validateEnv({ ...valid, QR_TOKEN_SECRET: 'short' })).toThrow('QR_TOKEN_SECRET');
  });

  it('parses PORT as a number', () => {
    expect(validateEnv({ ...valid, PORT: '4000' }).PORT).toBe(4000);
  });

  it.each(['DATABASE_URL', 'REDIS_URL', 'JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'QR_TOKEN_SECRET'])('rejects missing %s', (name) => {
    const env = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== name));

    expect(() => validateEnv(env)).toThrow(name);
  });

  it('rejects a PORT that is not a valid port number', () => {
    expect(() => validateEnv({ ...valid, PORT: 'abc' })).toThrow('PORT');
  });

  it('turns escaped \\n sequences of a one-line .env value into real line breaks', () => {
    const oneLine = privateKey.replace(/\n/g, '\\n');

    expect(validateEnv({ ...valid, JWT_PRIVATE_KEY: oneLine }).JWT_PRIVATE_KEY).toBe(privateKey);
  });

  it('rejects a key that is not a PEM RSA key', () => {
    expect(() => validateEnv({ ...valid, JWT_PRIVATE_KEY: 'not-a-key' })).toThrow('JWT_PRIVATE_KEY');
  });

  it('rejects a public key that does not match the private key', () => {
    const other = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    expect(() => validateEnv({ ...valid, JWT_PUBLIC_KEY: other.publicKey })).toThrow('JWT_PUBLIC_KEY');
  });

  it('rejects an unsafe DB_SCHEMA name', () => {
    expect(() => validateEnv({ ...valid, DB_SCHEMA: 'b2b; DROP TABLE users' })).toThrow('DB_SCHEMA');
  });
});
