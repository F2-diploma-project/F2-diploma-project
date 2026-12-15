import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { validateWorkerEnv } from '../src/config/env';
import { ImageStoragePort } from '../src/recognition/image-storage.port';
import { IMAGE_STORAGE } from '../src/recognition/recognition.tokens';
import { ProcessRecognitionUseCase } from '../src/recognition-worker/process-recognition.use-case';
import { FakeVisionAdapter } from '../src/recognition-worker/vision/fake-vision.adapter';
import { VisionPort, VisionRecognizeInput, VisionRecognizeResult } from '../src/recognition-worker/vision/vision.port';
import { hugePng, jpegWithExif, truncatedJpeg } from './support/image-fixtures';
import { createTestApp, TestApp } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

interface JobRow {
  status: string;
  error_code: string | null;
}

describe('Recognition Worker guards: tenant, missing photo, photo preparation', () => {
  const env = validateWorkerEnv(process.env);
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
  let t: TestApp;
  let worker: TestWorker;
  let useCase: ProcessRecognitionUseCase;
  let storage: ImageStoragePort;
  let fake: FakeVisionAdapter;
  const vision: VisionPort = {
    recognize: (input: VisionRecognizeInput): Promise<VisionRecognizeResult> => fake.recognize(input),
  };
  let venueId: string;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker(vision);
    useCase = worker.context.get(ProcessRecognitionUseCase, { strict: false });
    storage = worker.context.get<ImageStoragePort>(IMAGE_STORAGE, { strict: false });
  });

  afterAll(async () => {
    await worker.close();
    await t.close();
    s3.destroy();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await t.reset();
    fake = new FakeVisionAdapter([{ raw: [{ name: 'Невідома страва', quantity: 1, confidence: 0.5, box: null }] }]);
    venueId = await t.createVenue();
    userId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
  });

  async function newId(): Promise<string> {
    return (await t.pool.query<{ id: string }>('SELECT uuidv7() AS id')).rows[0]?.id ?? '';
  }
  async function seed(opts: { body: Buffer | null; imageKey?: string }): Promise<string> {
    const id = await newId();
    const key = opts.imageKey ?? `venues/${venueId}/jobs/${id}.jpg`;
    if (opts.body) {
      await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: opts.body, ContentType: 'image/jpeg' }));
    }
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status) VALUES ($1, $2, $3, $4, 'queued')`,
      [id, venueId, userId, key],
    );
    return id;
  }
  const job = async (id: string): Promise<JobRow> =>
    (await t.pool.query<JobRow>('SELECT status, error_code FROM recognition_jobs WHERE id = $1', [id])).rows[0] as JobRow;

  async function expectFailed(id: string, code: string): Promise<void> {
    await expect(useCase.run(id)).rejects.toMatchObject({ name: 'UnrecoverableError', message: code });
    expect(await job(id)).toEqual({ status: 'failed', error_code: code });
    expect(fake.calls).toHaveLength(0);
  }

  it('a photo key under another venue -> TENANT_MISMATCH, storage.get never called, no Vision', async () => {
    const otherVenue = await t.createVenue();
    const id = await newId();
    const key = `venues/${otherVenue}/jobs/${id}.jpg`;
    await t.pool.query(
      `INSERT INTO recognition_jobs (id, venue_id, created_by, image_key, status) VALUES ($1, $2, $3, $4, 'queued')`,
      [id, venueId, userId, key],
    );
    const get = jest.spyOn(storage, 'get');

    await expectFailed(id, 'TENANT_MISMATCH');
    expect(get).not.toHaveBeenCalled();
  });

  it('a queue message naming another venue -> TENANT_MISMATCH, no Vision', async () => {
    const otherVenue = await t.createVenue();
    const id = await seed({ body: null });
    const get = jest.spyOn(storage, 'get');

    await expect(useCase.run(id, { venueId: otherVenue })).rejects.toMatchObject({ name: 'UnrecoverableError', message: 'TENANT_MISMATCH' });
    expect(await job(id)).toEqual({ status: 'failed', error_code: 'TENANT_MISMATCH' });
    expect(get).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
  });

  it('a photo key of another job prefix -> TENANT_MISMATCH', async () => {
    const other = await newId();
    const id = await seed({ body: null, imageKey: `venues/${venueId}/jobs/${other}.jpg` });
    const get = jest.spyOn(storage, 'get');

    await expectFailed(id, 'TENANT_MISMATCH');
    expect(get).not.toHaveBeenCalled();
  });

  it('a message venue_id that differs from the job row -> TENANT_MISMATCH', async () => {
    const id = await seed({ body: await jpegWithExif(100, 100) });
    const get = jest.spyOn(storage, 'get');

    await expect(useCase.run(id, { venueId: await t.createVenue() })).rejects.toMatchObject({ message: 'TENANT_MISMATCH' });
    expect((await job(id)).error_code).toBe('TENANT_MISMATCH');
    expect(get).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
  });

  it('the photo is not in the storage -> IMAGE_MISSING', async () => {
    const id = await seed({ body: null });
    await expectFailed(id, 'IMAGE_MISSING');
  });

  it('8000x5001 photo -> IMAGE_CORRUPT, 0 Vision calls', async () => {
    await expectFailed(await seed({ body: await hugePng() }), 'IMAGE_CORRUPT');
  });

  it('a truncated file -> IMAGE_CORRUPT, 0 Vision calls', async () => {
    await expectFailed(await seed({ body: await truncatedJpeg() }), 'IMAGE_CORRUPT');
  });

  it('a good photo reaches Vision resized to 1024, jpeg, with no EXIF/GPS', async () => {
    const id = await seed({ body: await jpegWithExif(2000, 1500) });

    await useCase.run(id);

    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0] as VisionRecognizeInput;
    expect(call.mimeType).toBe('image/jpeg');
    const meta = await sharp(call.image).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1024, 768]);
    expect(meta.exif).toBeUndefined();
  });
});
