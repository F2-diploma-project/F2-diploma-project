import { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { PasswordHasher } from '../../src/auth/password-hasher';
import { configureApp } from '../../src/configure-app';
import { PG_POOL } from '../../src/database/database.module';
import { RECOGNITION_QUEUE } from '../../src/recognition/recognition.tokens';
import type { RecognitionQueue } from '../../src/recognition/recognition.queue';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { attachContractRecorder } from './contract';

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
  /** A venue network (PRD 7); `venueIds` join it. */
  createNetwork: (name?: string, venueIds?: string[]) => Promise<string>;
  /** A network owner who can log in with TEST_PASSWORD. */
  createOwner: (networkId: string, login: string) => Promise<string>;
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
  // Test keys are set by test/support/setup-env.ts before the app module is imported.
  const privateKey = process.env.JWT_PRIVATE_KEY ?? '';

  const moduleRef = await Test.createTestingModule({ imports: [AppModule, ...extraImports] }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  app.useLogger(false);
  attachContractRecorder(app);
  configureApp(app);
  await app.init();

  const pool = app.get<Pool>(PG_POOL);
  const redis = app.get<Redis>(REDIS_CLIENT);
  if (redis.status !== 'ready') {
    await new Promise<void>((resolve) => redis.once('ready', () => { resolve(); }));
  }
  const hasher = app.get(PasswordHasher);
  const server = app.getHttpServer();

  const s3 = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '', secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '' },
  });
  const clearBucket = async (): Promise<void> => {
    const listed = await s3.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET }));
    const keys = (listed.Contents ?? []).flatMap((object) => (object.Key ? [{ Key: object.Key }] : []));
    if (keys.length > 0) await s3.send(new DeleteObjectsCommand({ Bucket: process.env.S3_BUCKET, Delete: { Objects: keys } }));
  };

  const testApp: TestApp = {
    app,
    http: () => request(server),
    pool,
    redis,
    privateKey,
    close: async () => {
      await app.close();
      s3.destroy();
    },
    reset: async () => {
      await pool.query('TRUNCATE recognition_jobs, category_pairs CASCADE');
      await clearBucket();
      await app.get<RecognitionQueue>(RECOGNITION_QUEUE).queues.main.obliterate({ force: true });
      await pool.query('TRUNCATE redemption_log, qr_tokens, orders, lot_status_history, lot_bundle_items, lots, menu_items, categories, api_keys, refresh_tokens, users, venues, networks CASCADE');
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
    createNetwork: async (name = 'Мережа «Хліб»', venueIds = []) => {
      const result = await pool.query<{ id: string }>('INSERT INTO networks (name) VALUES ($1) RETURNING id', [name]);
      const id = result.rows[0]?.id;
      if (!id) throw new Error('Network was not created');
      if (venueIds.length > 0) await pool.query('UPDATE venues SET network_id = $1 WHERE id = ANY($2::uuid[])', [id, venueIds]);
      return id;
    },
    createOwner: async (networkId, login) => {
      const passwordHash = await hasher.hash(TEST_PASSWORD);
      const result = await pool.query<{ id: string }>(
        `INSERT INTO users (network_id, login, display_name, password_hash, role)
         VALUES ($1, $2, $2, $3, 'owner') RETURNING id`,
        [networkId, login, passwordHash],
      );
      const id = result.rows[0]?.id;
      if (!id) throw new Error('Owner was not created');
      return id;
    },
    login: async (login, password = TEST_PASSWORD) => {
      const response = await request(server).post('/v1/auth/login').send({ login, password }).expect(200);
      return response.body as TokenPairBody;
    },
  };
  return testApp;
}
