import sharp from 'sharp';
import { PasswordHasher } from '../src/auth/password-hasher';
import { createOperator } from '../src/platform/platform-setup';
import { ImageStoragePort } from '../src/recognition/image-storage.port';
import { IMAGE_STORAGE } from '../src/recognition/recognition.tokens';
import { createTestApp, TestApp } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';

interface VenueBody {
  id: string;
  photo_url: string | null;
}

describe('Platform operator: venue photo', () => {
  let t: TestApp;
  let venueId: string;
  let operator: string;
  let photoWithGps: Buffer;

  beforeAll(async () => {
    t = await createTestApp();
    // A photo with EXIF location data that must not survive the upload.
    photoWithGps = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#a06030' } })
      .withExif({ IFD0: { Copyright: 'secret-owner' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '50/1 27/1 0/1' } })
      .jpeg()
      .toBuffer();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ name: 'Пекарня «Жито»' });
    await createOperator(t.pool, t.app.get(PasswordHasher), {
      login: 'operator.ira',
      displayName: 'Ірина',
      password: OPERATOR_PASSWORD,
    });
    operator = (await t.login('operator.ira', OPERATOR_PASSWORD)).access_token;
  });

  const asOperator = (): [string, string] => ['Authorization', `Bearer ${operator}`];

  function upload(file: Buffer, contentType = 'image/jpeg', id = venueId, bearer = operator) {
    return t
      .http()
      .put(`/v1/platform/venues/${id}/photo`)
      .set('Authorization', `Bearer ${bearer}`)
      .attach('image', file, { filename: 'venue', contentType });
  }

  async function photoKey(): Promise<string | null> {
    const result = await t.pool.query<{ photo_key: string | null }>('SELECT photo_key FROM venues WHERE id = $1', [venueId]);
    return result.rows[0]?.photo_key ?? null;
  }

  it('has no photo at first', async () => {
    const list = await t.http().get('/v1/platform/venues').set(...asOperator()).expect(200);
    expect((list.body as { items: VenueBody[] }).items[0]?.photo_url).toBeNull();
    await t.http().get(`/v1/platform/venues/${venueId}/photo`).set(...asOperator()).expect(404);
  });

  it('stores a cleaned copy: smaller, JPEG, without EXIF, and serves it to the operator', async () => {
    const response = await upload(photoWithGps).expect(200);
    const url = (response.body as VenueBody).photo_url;
    expect(url).toMatch(new RegExp(`^/v1/platform/venues/${venueId}/photo\\?v=[0-9a-f-]{36}$`));

    const photo = await t.http().get(url ?? '').set(...asOperator()).buffer(true).expect(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');
    const meta = await sharp(photo.body as Buffer).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(1024);
    expect(meta.exif).toBeUndefined();
    expect((photo.body as Buffer).includes(Buffer.from('secret-owner'))).toBe(false);
  });

  it('replaces the photo and removes the old file', async () => {
    await upload(photoWithGps).expect(200);
    const first = await photoKey();
    await upload(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).png().toBuffer(), 'image/png').expect(200);
    const second = await photoKey();

    expect(second).not.toBe(first);
    const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
    expect(await storage.get(first ?? '')).toBeNull();
    expect(await storage.get(second ?? '')).not.toBeNull();
  });

  it('answers 400 INVALID_IMAGE for a file that is not a photo and keeps the venue unchanged', async () => {
    const response = await upload(Buffer.from('not a photo at all'), 'image/jpeg').expect(400);
    expect((response.body as { code: string }).code).toBe('INVALID_IMAGE');
    expect(await photoKey()).toBeNull();
  });

  it('answers 404 for an unknown venue and 400 for a malformed id', async () => {
    await upload(photoWithGps, 'image/jpeg', '0193a0c2-0000-7000-8000-000000000000').expect(404);
    await upload(photoWithGps, 'image/jpeg', 'not-a-uuid').expect(400);
  });

  it('is closed to venue staff', async () => {
    await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
    const admin = (await t.login('admin.a')).access_token;
    await upload(photoWithGps, 'image/jpeg', venueId, admin).expect(403);
    await t.http().get(`/v1/platform/venues/${venueId}/photo`).set('Authorization', `Bearer ${admin}`).expect(403);
  });
});
