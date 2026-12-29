import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { validateEnv, validateWorkerEnv } from './env';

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
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'b2b-photos',
  S3_ACCESS_KEY_ID: 'access-id',
  S3_SECRET_ACCESS_KEY: 'secret-access-key',
  PUBLIC_BASE_URL: 'https://api.example.org',
  POS_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
};

describe('validateEnv', () => {
  it('accepts valid variables and applies defaults for PORT and DB_SCHEMA', () => {
    expect(validateEnv(valid)).toMatchObject({ ...valid, PORT: 3000, DB_SCHEMA: 'b2b' });
  });

  it('rejects a QR token secret shorter than 32 characters', () => {
    expect(() => validateEnv({ ...valid, QR_TOKEN_SECRET: 'short' })).toThrow('QR_TOKEN_SECRET');
  });

  it('takes PUBLIC_BASE_URL only as an absolute http(s) address without a trailing slash (surprise photos, R9)', () => {
    expect(validateEnv(valid).PUBLIC_BASE_URL).toBe('https://api.example.org');
    expect(validateEnv({ ...valid, PUBLIC_BASE_URL: 'http://localhost:3000' }).PUBLIC_BASE_URL).toBe('http://localhost:3000');
    for (const bad of ['api.example.org', 'ftp://api.example.org', 'https://api.example.org/', 'not a url', '']) {
      expect(() => validateEnv({ ...valid, PUBLIC_BASE_URL: bad })).toThrow('PUBLIC_BASE_URL');
    }
  });

  it('parses PORT as a number', () => {
    expect(validateEnv({ ...valid, PORT: '4000' }).PORT).toBe(4000);
  });

  it.each([
    'DATABASE_URL',
    'REDIS_URL',
    'JWT_PRIVATE_KEY',
    'JWT_PUBLIC_KEY',
    'QR_TOKEN_SECRET',
    'S3_ENDPOINT',
    'S3_BUCKET',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'PUBLIC_BASE_URL',
    'POS_TOKEN_ENCRYPTION_KEY',
  ])('rejects missing %s', (name) => {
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

  it('defaults S3_REGION to us-east-1', () => {
    expect(validateEnv({ ...valid, S3_REGION: undefined }).S3_REGION).toBe('us-east-1');
  });

  it('rejects an S3_ENDPOINT that is not an http(s) URL', () => {
    expect(() => validateEnv({ ...valid, S3_ENDPOINT: 'ftp://storage' })).toThrow('S3_ENDPOINT');
  });

  it('rejects an S3_BUCKET that is not a valid bucket name', () => {
    expect(() => validateEnv({ ...valid, S3_BUCKET: 'Bad_Bucket' })).toThrow('S3_BUCKET');
  });

  describe('POS settings (TC-1.16)', () => {
    it.each([
      ['not base64', '!!!not-base64!!!'],
      ['16 bytes', randomBytes(16).toString('base64')],
      ['33 bytes', randomBytes(33).toString('base64')],
      ['blank', '   '],
    ])('rejects POS_TOKEN_ENCRYPTION_KEY that is %s', (_label, key) => {
      expect(() => validateEnv({ ...valid, POS_TOKEN_ENCRYPTION_KEY: key })).toThrow('POS_TOKEN_ENCRYPTION_KEY');
    });

    it('never puts the key value into the error message', () => {
      const bad = randomBytes(16).toString('base64');
      expect(() => validateEnv({ ...valid, POS_TOKEN_ENCRYPTION_KEY: bad })).not.toThrow(bad);
    });

    it('treats POSTER_API_BASE_URL and POSTER_APPLICATION_SECRET as optional', () => {
      const env = validateEnv(valid);

      expect(env.POSTER_API_BASE_URL).toBeUndefined();
      expect(env.POSTER_APPLICATION_SECRET).toBeUndefined();
    });

    it('passes POSTER_API_BASE_URL and POSTER_APPLICATION_SECRET through when set', () => {
      const env = validateEnv({
        ...valid,
        POSTER_API_BASE_URL: 'http://127.0.0.1:18700/api',
        POSTER_APPLICATION_SECRET: 'app-secret',
      });

      expect(env.POSTER_API_BASE_URL).toBe('http://127.0.0.1:18700/api');
      expect(env.POSTER_APPLICATION_SECRET).toBe('app-secret');
    });
  });
});

describe('fiscal receipt settings (PRD 6, NFR-FIS)', () => {
  const fiscalKey = randomBytes(32).toString('base64');

  it('keeps the module off and the provider fake by default, with no key needed', () => {
    const env = validateEnv(valid);

    expect(env.FISCAL_RECEIPTS_ENABLED).toBe(false);
    expect(env.FISCAL_PROVIDER).toBe('fake');
    expect(env.CHECKBOX_API_URL).toBe('https://api.checkbox.ua');
    expect(env.FISCAL_KEY_ENCRYPTION_KEY).toBeUndefined();
  });

  it('turns the module on only with the exact value true and a 32-byte key', () => {
    const env = validateEnv({ ...valid, FISCAL_RECEIPTS_ENABLED: 'true', FISCAL_KEY_ENCRYPTION_KEY: fiscalKey });

    expect(env.FISCAL_RECEIPTS_ENABLED).toBe(true);
    expect(env.FISCAL_KEY_ENCRYPTION_KEY).toBe(fiscalKey);
  });

  it.each(['TRUE', '1', 'yes', 'on'])('rejects FISCAL_RECEIPTS_ENABLED=%s instead of guessing', (value) => {
    expect(() => validateEnv({ ...valid, FISCAL_RECEIPTS_ENABLED: value })).toThrow('FISCAL_RECEIPTS_ENABLED');
  });

  it('needs FISCAL_KEY_ENCRYPTION_KEY when the module is on and never prints a bad value', () => {
    expect(() => validateEnv({ ...valid, FISCAL_RECEIPTS_ENABLED: 'true' })).toThrow('FISCAL_KEY_ENCRYPTION_KEY');
    const bad = randomBytes(16).toString('base64');
    expect(() => validateEnv({ ...valid, FISCAL_RECEIPTS_ENABLED: 'true', FISCAL_KEY_ENCRYPTION_KEY: bad })).toThrow(
      'FISCAL_KEY_ENCRYPTION_KEY',
    );
    expect(() => validateEnv({ ...valid, FISCAL_RECEIPTS_ENABLED: 'true', FISCAL_KEY_ENCRYPTION_KEY: bad })).not.toThrow(bad);
  });

  it('refuses the POS key as the fiscal key (each module has its own key)', () => {
    expect(() =>
      validateEnv({ ...valid, FISCAL_RECEIPTS_ENABLED: 'true', FISCAL_KEY_ENCRYPTION_KEY: valid.POS_TOKEN_ENCRYPTION_KEY }),
    ).toThrow('FISCAL_KEY_ENCRYPTION_KEY');
  });

  it('accepts only checkbox or fake as FISCAL_PROVIDER and only an http(s) CHECKBOX_API_URL', () => {
    expect(validateEnv({ ...valid, FISCAL_PROVIDER: 'checkbox' }).FISCAL_PROVIDER).toBe('checkbox');
    expect(() => validateEnv({ ...valid, FISCAL_PROVIDER: 'vchasno' })).toThrow('FISCAL_PROVIDER');
    expect(() => validateEnv({ ...valid, CHECKBOX_API_URL: 'ftp://api.checkbox.ua' })).toThrow('CHECKBOX_API_URL');
    expect(validateEnv({ ...valid, CHECKBOX_API_URL: 'https://dev-api.checkbox.ua/' }).CHECKBOX_API_URL).toBe(
      'https://dev-api.checkbox.ua',
    );
  });

  it('reads the same fiscal settings for the Worker', () => {
    const env = validateWorkerEnv({
      DATABASE_URL: valid.DATABASE_URL,
      REDIS_URL: valid.REDIS_URL,
      S3_ENDPOINT: valid.S3_ENDPOINT,
      S3_BUCKET: valid.S3_BUCKET,
      S3_ACCESS_KEY_ID: valid.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: valid.S3_SECRET_ACCESS_KEY,
      POS_TOKEN_ENCRYPTION_KEY: valid.POS_TOKEN_ENCRYPTION_KEY,
      FISCAL_RECEIPTS_ENABLED: 'true',
      FISCAL_KEY_ENCRYPTION_KEY: fiscalKey,
    });

    expect(env).toMatchObject({ FISCAL_RECEIPTS_ENABLED: true, FISCAL_PROVIDER: 'fake', FISCAL_KEY_ENCRYPTION_KEY: fiscalKey });
  });
});

describe('validateWorkerEnv', () => {
  const worker = {
    DATABASE_URL: valid.DATABASE_URL,
    REDIS_URL: valid.REDIS_URL,
    S3_ENDPOINT: valid.S3_ENDPOINT,
    S3_REGION: valid.S3_REGION,
    S3_BUCKET: valid.S3_BUCKET,
    S3_ACCESS_KEY_ID: valid.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: valid.S3_SECRET_ACCESS_KEY,
    POS_TOKEN_ENCRYPTION_KEY: valid.POS_TOKEN_ENCRYPTION_KEY,
  };
  const geminiKey = 'gemini-key-value-that-must-stay-secret';

  it('needs no JWT keys and defaults to the fake provider with a daily limit of 400', () => {
    expect(validateWorkerEnv(worker)).toMatchObject({
      ...worker,
      DB_SCHEMA: 'b2b',
      VISION_PROVIDER: 'fake',
      GEMINI_API_KEY: undefined,
      GEMINI_DAILY_LIMIT: 400,
    });
  });

  it('accepts the fake provider without a key and does not keep a stray key', () => {
    const env = validateWorkerEnv({ ...worker, VISION_PROVIDER: 'fake', GEMINI_API_KEY: geminiKey });

    expect(env.VISION_PROVIDER).toBe('fake');
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it('accepts the gemini provider with a key', () => {
    const env = validateWorkerEnv({ ...worker, VISION_PROVIDER: 'gemini', GEMINI_API_KEY: geminiKey });

    expect(env.VISION_PROVIDER).toBe('gemini');
    expect(env.GEMINI_API_KEY).toBe(geminiKey);
  });

  it.each([undefined, '', '   '])('rejects the gemini provider with the key %p', (key) => {
    expect(() => validateWorkerEnv({ ...worker, VISION_PROVIDER: 'gemini', GEMINI_API_KEY: key })).toThrow('GEMINI_API_KEY');
  });

  it('rejects an unknown provider without echoing its value', () => {
    expect(() => validateWorkerEnv({ ...worker, VISION_PROVIDER: geminiKey })).toThrow('VISION_PROVIDER');
    expect(() => validateWorkerEnv({ ...worker, VISION_PROVIDER: geminiKey })).not.toThrow(geminiKey);
  });

  it('parses GEMINI_DAILY_LIMIT as a positive integer', () => {
    expect(validateWorkerEnv({ ...worker, GEMINI_DAILY_LIMIT: '50' }).GEMINI_DAILY_LIMIT).toBe(50);
  });

  it.each(['0', '-1', 'abc', '1.5'])('rejects GEMINI_DAILY_LIMIT=%s', (limit) => {
    expect(() => validateWorkerEnv({ ...worker, GEMINI_DAILY_LIMIT: limit })).toThrow('GEMINI_DAILY_LIMIT');
  });

  it.each([
    'DATABASE_URL',
    'REDIS_URL',
    'S3_ENDPOINT',
    'S3_BUCKET',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'POS_TOKEN_ENCRYPTION_KEY',
  ])(
    'rejects missing %s',
    (name) => {
      const env = Object.fromEntries(Object.entries(worker).filter(([key]) => key !== name));

      expect(() => validateWorkerEnv(env)).toThrow(name);
    },
  );

  it.each([
    ['not base64', '!!!not-base64!!!'],
    ['16 bytes', randomBytes(16).toString('base64')],
  ])('rejects POS_TOKEN_ENCRYPTION_KEY that is %s (TC-1.16)', (_label, key) => {
    expect(() => validateWorkerEnv({ ...worker, POS_TOKEN_ENCRYPTION_KEY: key })).toThrow('POS_TOKEN_ENCRYPTION_KEY');
  });

  it('never puts the key value into an error message', () => {
    let message = '';
    try {
      validateWorkerEnv({ ...worker, VISION_PROVIDER: 'gemini', GEMINI_API_KEY: geminiKey, GEMINI_DAILY_LIMIT: '0' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('GEMINI_DAILY_LIMIT');
    expect(message).not.toContain(geminiKey);
  });
});
