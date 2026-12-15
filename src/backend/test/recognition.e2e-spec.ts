import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { validateWorkerEnv } from '../src/config/env';
import { FakeVisionAdapter, FakeVisionStep } from '../src/recognition-worker/vision/fake-vision.adapter';
import { VisionPort, VisionRecognizeInput, VisionRecognizeResult } from '../src/recognition-worker/vision/vision.port';
import { createTestApp, TestApp, TEST_PASSWORD } from './support/test-app';
import { createTestWorker, TestWorker } from './support/test-worker';

const JOBS_URL = '/v1/venue/recognition-jobs';
const MENU_PRICE = 5000;

interface JobBody {
  id: string;
  status: string;
  attempts: number;
  error_code: string | null;
  created_at: string;
  finished_at: string | null;
  items: {
    id: string;
    position: number;
    name: string;
    quantity: number;
    confidence: number;
    review_status: string;
    lot_id: string | null;
    menu_item_id: string | null;
  }[];
}

describe('Recognition: photo -> Worker -> draft lot -> GET (tracer)', () => {
  const env = validateWorkerEnv(process.env);
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
  let t: TestApp;
  let worker: TestWorker;
  let fake: FakeVisionAdapter;
  // The Worker holds this stand-in for its whole life; each test points it at a fresh script.
  const vision: VisionPort = {
    recognize: (input: VisionRecognizeInput): Promise<VisionRecognizeResult> => fake.recognize(input),
  };

  let venueId: string;
  let menuItemId: string;
  let token: string;
  let jpeg: Buffer;
  let png: Buffer;

  const script = (...steps: FakeVisionStep[]): void => {
    fake = new FakeVisionAdapter(steps);
  };
  const croissantReply = (): FakeVisionStep => ({
    raw: [{ name: 'Круасан', quantity: 3, confidence: 0.9, box: null }],
  });

  beforeAll(async () => {
    t = await createTestApp();
    worker = await createTestWorker(vision);
    const base = { create: { width: 8, height: 8, channels: 3 as const, background: '#c08040' } };
    jpeg = await sharp(base).jpeg().toBuffer();
    png = await sharp(base).png().toBuffer();
  });

  afterAll(async () => {
    await worker.close();
    await t.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await t.reset();
    script(croissantReply());
    venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    const category = await t.pool.query<{ id: string }>(
      "INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id",
      [venueId],
    );
    const item = await t.pool.query<{ id: string }>(
      "INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, 'Круасан', $3) RETURNING id",
      [venueId, category.rows[0]?.id, MENU_PRICE],
    );
    menuItemId = item.rows[0]?.id ?? '';
  });

  const upload = (file: Buffer, contentType: string, bearer = token) =>
    t.http().post(JOBS_URL).set('Authorization', `Bearer ${bearer}`).attach('image', file, { filename: 'shelf', contentType });

  async function waitForStatus(jobId: string, status: string, bearer = token): Promise<JobBody> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const response = await t.http().get(`${JOBS_URL}/${jobId}`).set('Authorization', `Bearer ${bearer}`).expect(200);
      const body = response.body as JobBody;
      if (body.status === status) return body;
      if (Date.now() > deadline) throw new Error(`Job ${jobId} is ${body.status}, expected ${status}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it('accepts a JPEG with 202, a Location and the photo stored under the venue and job id', async () => {
    const response = await upload(jpeg, 'image/jpeg').expect(202);
    const body = response.body as { job_id: string; status: string };

    expect(body.status).toBe('queued');
    expect(response.headers.location).toBe(`${JOBS_URL}/${body.job_id}`);
    const stored = await s3.send(
      new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: `venues/${venueId}/jobs/${body.job_id}.jpg` }),
    );
    expect(stored.ContentLength).toBe(jpeg.length);
    const row = await t.pool.query<{ created_by: string; venue_id: string }>(
      'SELECT created_by, venue_id FROM recognition_jobs WHERE id = $1',
      [body.job_id],
    );
    expect(row.rows[0]?.venue_id).toBe(venueId);
  });

  it('runs the job to completed: a draft lot at the menu price appears and GET returns it', async () => {
    const accepted = (await upload(jpeg, 'image/jpeg').expect(202)).body as { job_id: string };

    const job = await waitForStatus(accepted.job_id, 'completed');

    expect(job.error_code).toBeNull();
    expect(job.finished_at).not.toBeNull();
    expect(job.items).toHaveLength(1);
    const item = job.items[0];
    expect(item).toMatchObject({ position: 1, name: 'Круасан', quantity: 3, confidence: 0.9, menu_item_id: menuItemId });
    expect(item?.lot_id).toEqual(expect.any(String));

    const drafts = await t.http().get('/v1/venue/lots?status=draft').set('Authorization', `Bearer ${token}`).expect(200);
    const lots = (drafts.body as { items: { id: string; name: string; base_price_minor: number; quantity: number; status: string; menu_item_id: string }[] }).items;
    expect(lots).toHaveLength(1);
    expect(lots[0]).toMatchObject({
      id: item?.lot_id,
      name: 'Круасан',
      quantity: 3,
      status: 'draft',
      base_price_minor: MENU_PRICE / 2,
      menu_item_id: menuItemId,
    });
  });

  it('hands the stored photo bytes and the venue menu names to the Vision port', async () => {
    const accepted = (await upload(jpeg, 'image/jpeg').expect(202)).body as { job_id: string };
    await waitForStatus(accepted.job_id, 'completed');

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.image.equals(jpeg)).toBe(true);
    expect(fake.calls[0]?.menuNames).toEqual(['Круасан']);
    expect(fake.calls[0]?.jobId).toBe(accepted.job_id);
    expect(fake.calls[0]?.mimeType).toBe('image/jpeg');
  });

  it('accepts a PNG and completes the job', async () => {
    const accepted = (await upload(png, 'image/png').expect(202)).body as { job_id: string };

    const job = await waitForStatus(accepted.job_id, 'completed');

    expect(job.items).toHaveLength(1);
    // Slice 4: the worker re-encodes every photo to JPEG before Vision.
    expect(fake.calls[0]?.mimeType).toBe('image/jpeg');
  });

  it('rejects a request without a file with 400', async () => {
    await t.http().post(JOBS_URL).set('Authorization', `Bearer ${token}`).expect(400);
  });

  it('requires a token', async () => {
    await t.http().post(JOBS_URL).attach('image', jpeg, { filename: 'shelf', contentType: 'image/jpeg' }).expect(401);
    await t.http().get(`${JOBS_URL}/${randomUUID()}`).expect(401);
  });

  it("does not show a venue's job to another venue", async () => {
    const accepted = (await upload(jpeg, 'image/jpeg').expect(202)).body as { job_id: string };
    const otherVenue = await t.createVenue({ name: 'Інша кав’ярня' });
    await t.createStaff({ venueId: otherVenue, login: 'cashier.petro', role: 'cashier' });
    const other = (await t.login('cashier.petro', TEST_PASSWORD)).access_token;

    await t.http().get(`${JOBS_URL}/${accepted.job_id}`).set('Authorization', `Bearer ${other}`).expect(404);
    await waitForStatus(accepted.job_id, 'completed');
  });

  it('answers 404 for an unknown job and 400 for a malformed id', async () => {
    await t.http().get(`${JOBS_URL}/${randomUUID()}`).set('Authorization', `Bearer ${token}`).expect(404);
    await t.http().get(`${JOBS_URL}/not-a-uuid`).set('Authorization', `Bearer ${token}`).expect(400);
  });
});
