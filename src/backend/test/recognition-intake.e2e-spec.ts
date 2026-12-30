import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { connect, type Server } from 'node:net';
import sharp from 'sharp';
import { createApiKey } from '../src/cli/api-key-setup';
import { ImageStoragePort } from '../src/storage/image-storage.port';
import type { RecognitionQueue } from '../src/recognition/recognition.queue';
import { RECOGNITION_QUEUE } from '../src/recognition/recognition.tokens';
import { IMAGE_STORAGE } from '../src/storage/storage.tokens';
import { createTestApp, TestApp } from './support/test-app';

/** Forces a GC so that rss shows what is still held, not garbage that has not been collected yet. */
function collectGarbage(): void {
  setFlagsFromString('--expose-gc');
  (runInNewContext('gc') as () => void)();
}

const JOBS_URL = '/v1/venue/recognition-jobs';
const MAX_BYTES = 10_485_760;

describe('Recognition intake: upload validation, failures and access', () => {
  const s3 = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
    },
  });
  let t: TestApp;
  let venueId: string;
  let token: string;
  let jpeg: Buffer;

  beforeAll(async () => {
    t = await createTestApp();
    jpeg = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#c08040' },
    })
      .jpeg()
      .toBuffer();
  });

  afterAll(async () => {
    await t.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
  });

  const post = (file: Buffer, contentType: string, bearer = token) =>
    t
      .http()
      .post(JOBS_URL)
      .set('Authorization', `Bearer ${bearer}`)
      .attach('image', file, { filename: 'shelf', contentType });

  let listening: number | undefined;
  const listenPort = async (): Promise<number> => {
    if (listening === undefined) {
      await t.app.listen(0);
      const address = (t.app.getHttpServer() as Server).address();
      listening = typeof address === 'object' && address ? address.port : 0;
    }
    return listening;
  };

  const rows = async (): Promise<number> =>
    Number((await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM recognition_jobs')).rows[0]?.n);
  const objects = async (): Promise<number> =>
    (await s3.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET }))).KeyCount ?? 0;

  async function expectNothingStored(): Promise<void> {
    expect(await rows()).toBe(0);
    expect(await objects()).toBe(0);
  }

  describe('file signature', () => {
    it('refuses a text file named .jpg with 400 INVALID_IMAGE and stores nothing', async () => {
      const response = await post(Buffer.from('not a picture'), 'image/jpeg').expect(400);
      expect((response.body as { code: string }).code).toBe('INVALID_IMAGE');
      await expectNothingStored();
    });

    it('refuses a truncated JPEG', async () => {
      await post(jpeg.subarray(0, jpeg.length - 10), 'image/jpeg').expect(400);
      await expectNothingStored();
    });

    it('refuses a GIF', async () => {
      await post(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'), 'image/gif').expect(400);
      await expectNothingStored();
    });

    it('refuses an empty (0-byte) file named .jpg', async () => {
      await post(Buffer.alloc(0), 'image/jpeg').expect(400);
      await expectNothingStored();
    });

    it('refuses a HEIC photo (an iPhone gallery format the server does not read)', async () => {
      const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1'), Buffer.alloc(64)]);
      const res = await post(heic, 'image/heic').expect(400);
      expect((res.body as { code: string }).code).toBe('INVALID_IMAGE');
      await expectNothingStored();
    });

    it('refuses a WebP: recognition takes only JPEG and PNG', async () => {
      const body = Buffer.concat([Buffer.from('WEBPVP8 ', 'latin1'), Buffer.alloc(16)]);
      const header = Buffer.alloc(8);
      header.write('RIFF', 0, 'latin1');
      header.writeUInt32LE(body.length, 4);
      await post(Buffer.concat([header, body]), 'image/webp').expect(400);
      await expectNothingStored();
    });

    it.each(['application/octet-stream', 'text/plain'])('ignores Content-Type %s for a real JPEG', async (type) => {
      await post(jpeg, type).expect(202);
    });

    it('refuses a request with no file, or with the wrong field, as INVALID_IMAGE', async () => {
      const none = await t.http().post(JOBS_URL).set('Authorization', `Bearer ${token}`).expect(400);
      expect((none.body as { code: string }).code).toBe('INVALID_IMAGE');
      const wrong = await t
        .http()
        .post(JOBS_URL)
        .set('Authorization', `Bearer ${token}`)
        .attach('photo', jpeg, { filename: 'shelf', contentType: 'image/jpeg' })
        .expect(400);
      expect((wrong.body as { code: string }).code).toBe('INVALID_IMAGE');
      await expectNothingStored();
    });
  });

  describe('size limit', () => {
    const jpegOfSize = (size: number): Buffer => {
      const body = Buffer.alloc(size - jpeg.length);
      return Buffer.concat([jpeg.subarray(0, jpeg.length - 2), body, jpeg.subarray(jpeg.length - 2)]);
    };

    it('accepts exactly 10 485 760 bytes', async () => {
      await post(jpegOfSize(MAX_BYTES), 'image/jpeg').expect(202);
    });

    it('refuses one byte more with 413 IMAGE_TOO_LARGE and max_bytes', async () => {
      const response = await post(jpegOfSize(MAX_BYTES + 1), 'image/jpeg').expect(413);
      expect(response.body).toMatchObject({
        code: 'IMAGE_TOO_LARGE',
        details: { max_bytes: MAX_BYTES },
      });
      await expectNothingStored();
    });

    /** Streams `total` bytes of a photo field from one small chunk, so the client never holds them itself. */
    async function streamUpload(total: number): Promise<{ status: number }> {
      const port = await listenPort();
      const boundary = 'xxbound';
      const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      );
      const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
      const chunk = Buffer.alloc(64 * 1024, 0x41);
      return new Promise<{ status: number }>((resolve, reject) => {
        const req = request({
          port,
          host: '127.0.0.1',
          method: 'POST',
          path: JOBS_URL,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': head.length + total + tail.length,
          },
        });
        req.on('response', (res) => {
          res.resume();
          resolve({ status: res.statusCode ?? 0 });
          req.destroy();
        });
        req.on('error', (error) => {
          if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
        });
        req.write(head);
        let sent = 0;
        const pump = (): void => {
          while (sent < total) {
            const part = chunk.subarray(0, Math.min(chunk.length, total - sent));
            sent += part.length;
            if (!req.write(part)) {
              req.once('drain', pump);
              return;
            }
          }
          req.end(tail);
        };
        pump();
      });
    }

    it('refuses 50 MB with 413 and does not buffer it (rss grows < 45 MB)', async () => {
      // Holding the whole 50 MB body would grow rss by at least 50 MB. rss is noisy in CI (coverage
      // instrumentation, other suites in the same process, allocator pages kept after GC: up to 36 MB seen),
      // so the limit sits between that noise and the 50 MB a buffered body would need.
      const total = 50 * 1024 * 1024;
      expect((await streamUpload(total)).status).toBe(413); // warm-up: allocator, parsers, sockets
      collectGarbage();
      const before = process.memoryUsage().rss;

      expect((await streamUpload(total)).status).toBe(413);

      collectGarbage();
      expect(process.memoryUsage().rss - before).toBeLessThan(45 * 1024 * 1024);
      await expectNothingStored();
    });
  });

  describe('access', () => {
    it('answers 401 without a token, with an expired and with a forged token', async () => {
      await t.http().post(JOBS_URL).attach('image', jpeg, { filename: 's', contentType: 'image/jpeg' }).expect(401);
      const userId = (await t.pool.query<{ id: string }>("SELECT id FROM users WHERE login = 'cashier.olena'")).rows[0]
        ?.id;
      const claims = { sub: userId, venue_id: venueId, role: 'cashier' };
      const expired = new JwtService().sign(claims, {
        algorithm: 'RS256',
        privateKey: t.privateKey,
        expiresIn: -10,
      });
      await post(jpeg, 'image/jpeg', expired).expect(401);
      const forged = new JwtService().sign(claims, {
        algorithm: 'HS256',
        secret: process.env.JWT_PUBLIC_KEY ?? '',
        expiresIn: 600,
      });
      await post(jpeg, 'image/jpeg', forged).expect(401);
      await t.http().get(`${JOBS_URL}/${randomUUID()}`).expect(401);
    });

    it('answers 401 UNAUTHORIZED to a B2C API key, as on every other /v1/venue route', async () => {
      const key = (await createApiKey(t.pool, 'b2c-module')).key;
      const response = await t
        .http()
        .post(JOBS_URL)
        .set('X-API-Key', key)
        .attach('image', jpeg, { filename: 's', contentType: 'image/jpeg' })
        .expect(401);
      expect((response.body as { code: string }).code).toBe('UNAUTHORIZED');
    });

    it('answers 401 to a token with a role outside admin and cashier (no such account exists, so 403 is unreachable)', async () => {
      const claims = { sub: randomUUID(), venue_id: venueId, role: 'courier' };
      const signed = new JwtService().sign(claims, {
        algorithm: 'RS256',
        privateKey: t.privateKey,
        expiresIn: 600,
      });
      await post(jpeg, 'image/jpeg', signed).expect(401);
      await t.http().get(`${JOBS_URL}/${randomUUID()}`).set('Authorization', `Bearer ${signed}`).expect(401);
    });

    it('answers an admin too', async () => {
      await t.createStaff({ venueId, login: 'admin.ivan', role: 'admin' });
      const admin = (await t.login('admin.ivan')).access_token;
      await post(jpeg, 'image/jpeg', admin).expect(202);
    });
  });

  describe('rate limit (10 photos per 60 s per employee)', () => {
    it('refuses the 11th photo with 429 and lets another employee through', async () => {
      for (let i = 0; i < 10; i += 1) await post(jpeg, 'image/jpeg').expect(202);

      const response = await post(jpeg, 'image/jpeg').expect(429);
      expect(response.body).toMatchObject({ code: 'RATE_LIMITED' });
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      expect(await rows()).toBe(10);

      await t.createStaff({ venueId, login: 'cashier.petro', role: 'cashier' });
      const other = (await t.login('cashier.petro')).access_token;
      await post(jpeg, 'image/jpeg', other).expect(202);
    });

    it('parallel uploads cannot pass the limit: exactly 10 accepted, the rest 429', async () => {
      const statuses = await Promise.all(Array.from({ length: 15 }, () => post(jpeg, 'image/jpeg').then((r) => r.status)));
      expect(statuses.filter((s) => s === 202)).toHaveLength(10);
      expect(statuses.filter((s) => s === 429)).toHaveLength(5);
      expect(await rows()).toBe(10);
    });

    it('a photo refused for a storage failure does not use up the limit', async () => {
      const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
      const spy = jest.spyOn(storage, 'put').mockRejectedValueOnce(new Error('minio down'));
      try {
        await post(jpeg, 'image/jpeg').expect(503);
      } finally {
        spy.mockRestore();
      }
      for (let i = 0; i < 10; i += 1) await post(jpeg, 'image/jpeg').expect(202);
    });

    it('does not count refused photos', async () => {
      for (let i = 0; i < 12; i += 1) await post(Buffer.from('nope'), 'image/jpeg').expect(400);
      await post(jpeg, 'image/jpeg').expect(202);
    });
  });

  describe('infrastructure failures', () => {
    it('answers 503 and leaves no row when the storage fails', async () => {
      const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
      const spy = jest.spyOn(storage, 'put').mockRejectedValueOnce(new Error('minio down'));
      try {
        const response = await post(jpeg, 'image/jpeg').expect(503);
        expect((response.body as { code: string }).code).toBe('SERVICE_UNAVAILABLE');
      } finally {
        spy.mockRestore();
      }
      expect(await rows()).toBe(0);
    });

    it('answers 503 and 0 rows when the INSERT fails', async () => {
      await t.pool.query(
        `CREATE OR REPLACE FUNCTION fail_job_insert() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END; $$ LANGUAGE plpgsql`,
      );
      await t.pool.query(
        'CREATE TRIGGER fail_job_insert BEFORE INSERT ON recognition_jobs FOR EACH ROW EXECUTE FUNCTION fail_job_insert()',
      );
      try {
        const response = await post(jpeg, 'image/jpeg').expect(503);
        expect((response.body as { code: string }).code).toBe('SERVICE_UNAVAILABLE');
      } finally {
        await t.pool.query('DROP TRIGGER fail_job_insert ON recognition_jobs');
        await t.pool.query('DROP FUNCTION fail_job_insert()');
      }
      expect(await rows()).toBe(0);
    });

    it('logs a failed cleanup of the stored photo when the INSERT fails', async () => {
      const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
      const del = jest.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('minio down'));
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      await t.pool.query(
        `CREATE OR REPLACE FUNCTION fail_job_insert() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END; $$ LANGUAGE plpgsql`,
      );
      await t.pool.query(
        'CREATE TRIGGER fail_job_insert BEFORE INSERT ON recognition_jobs FOR EACH ROW EXECUTE FUNCTION fail_job_insert()',
      );
      try {
        await post(jpeg, 'image/jpeg').expect(503);
      } finally {
        await t.pool.query('DROP TRIGGER fail_job_insert ON recognition_jobs');
        await t.pool.query('DROP FUNCTION fail_job_insert()');
        del.mockRestore();
      }
      const events = warn.mock.calls.map((call) => String(call[0]));
      warn.mockRestore();
      expect(events.some((line) => line.includes('recognition.orphan_delete_failed'))).toBe(true);
    });

    it('accepts the photo (202) and keeps the queued row for maintenance when enqueue fails, so a retry does not duplicate it', async () => {
      const queue = t.app.get<RecognitionQueue>(RECOGNITION_QUEUE);
      const spy = jest.spyOn(queue, 'enqueue').mockRejectedValueOnce(new Error('redis down'));
      try {
        const response = await post(jpeg, 'image/jpeg').expect(202);
        expect((response.body as { job_id: string }).job_id).toEqual(expect.any(String));
      } finally {
        spy.mockRestore();
      }
      const found = await t.pool.query<{ status: string }>('SELECT status FROM recognition_jobs');
      expect(found.rows.map((r) => r.status)).toEqual(['queued']);
    });
  });

  describe('GET', () => {
    it('answers an unknown job and another venue job with the same 404 body', async () => {
      const accepted = (await post(jpeg, 'image/jpeg').expect(202)).body as {
        job_id: string;
      };
      await t.createStaff({
        venueId: await t.createVenue({ name: 'Інша' }),
        login: 'cashier.other',
        role: 'cashier',
      });
      const other = (await t.login('cashier.other')).access_token;

      const foreign = await t
        .http()
        .get(`${JOBS_URL}/${accepted.job_id}`)
        .set('Authorization', `Bearer ${other}`)
        .expect(404);
      const unknown = await t
        .http()
        .get(`${JOBS_URL}/${randomUUID()}`)
        .set('Authorization', `Bearer ${other}`)
        .expect(404);
      expect(foreign.body).toEqual(unknown.body);
    });
  });

  describe('aborted connection', () => {
    it('leaves no row when the client drops mid-upload', async () => {
      const port = await listenPort();
      await new Promise<void>((resolve) => {
        const socket = connect(port, '127.0.0.1', () => {
          const boundary = 'xxbound';
          socket.write(
            `POST ${JOBS_URL} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${token}\r\n` +
              `Content-Type: multipart/form-data; boundary=${boundary}\r\nContent-Length: 100000\r\n\r\n` +
              `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
          );
          socket.write(jpeg.subarray(0, 50), () => {
            socket.destroy();
            resolve();
          });
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expectNothingStored();
    });
  });
});
