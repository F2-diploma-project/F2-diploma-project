import { generateKeyPairSync } from 'node:crypto';
import { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { PasswordHasher } from '../../src/auth/password-hasher';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { REDIS_CLIENT } from '../../src/redis/redis.module';

export const TEST_PASSWORD = 'correct-horse-battery';

export interface TestApp {
  app: INestApplication<App>;
  http: () => ReturnType<typeof request>;
  pool: Pool;
  redis: Redis;
  privateKey: string;
  close: () => Promise<void>;
  reset: () => Promise<void>;
  createVenue: (overrides?: Partial<VenueSeed>) => Promise<string>;
  createStaff: (seed: StaffSeed) => Promise<string>;
  login: (login: string, password?: string) => Promise<TokenPairBody>;
}

export interface VenueSeed {
  name: string;
  timezone: string;
}

export interface StaffSeed {
  venueId: string;
  login: string;
  role: 'admin' | 'cashier';
  displayName?: string;
  password?: string;
  isActive?: boolean;
}

export interface TokenPairBody {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export async function createTestApp(extraImports: ModuleMetadata['imports'] = []): Promise<TestApp> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  process.env.JWT_PRIVATE_KEY = privateKey;
  process.env.JWT_PUBLIC_KEY = publicKey;

  const moduleRef = await Test.createTestingModule({ imports: [AppModule, ...extraImports] }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
  configureApp(app);
  await app.init();

  const pool = app.get<Pool>(PG_POOL);
  const redis = app.get<Redis>(REDIS_CLIENT);
  if (redis.status !== 'ready') {
    await new Promise<void>((resolve) => redis.once('ready', () => { resolve(); }));
  }
  const hasher = app.get(PasswordHasher);
  const server = app.getHttpServer();

  const testApp: TestApp = {
    app,
    http: () => request(server),
    pool,
    redis,
    privateKey,
    close: () => app.close(),
    reset: async () => {
      await pool.query('TRUNCATE refresh_tokens, users, venues CASCADE');
      await redis.flushdb();
    },
    createVenue: async (overrides = {}) => {
      const result = await pool.query<{ id: string }>(
        `INSERT INTO venues (name, address, latitude, longitude, timezone)
         VALUES ($1, 'вул. Хрещатик, 1, Київ', 50.4501, 30.5234, $2) RETURNING id`,
        [overrides.name ?? 'Пекарня «Жито»', overrides.timezone ?? 'Europe/Kyiv'],
      );
      const row = result.rows[0];
      if (!row) throw new Error('Venue was not created');
      return row.id;
    },
    createStaff: async (seed) => {
      const passwordHash = await hasher.hash(seed.password ?? TEST_PASSWORD);
      const result = await pool.query<{ id: string }>(
        `INSERT INTO users (venue_id, login, display_name, password_hash, role, is_active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [seed.venueId, seed.login, seed.displayName ?? seed.login, passwordHash, seed.role, seed.isActive ?? true],
      );
      const row = result.rows[0];
      if (!row) throw new Error('Staff account was not created');
      return row.id;
    },
    login: async (login, password = TEST_PASSWORD) => {
      const response = await request(server).post('/v1/auth/login').send({ login, password }).expect(200);
      return response.body as TokenPairBody;
    },
  };
  return testApp;
}
