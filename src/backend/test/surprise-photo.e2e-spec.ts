import sharp from 'sharp';
import type { ImageStoragePort } from '../src/storage/image-storage.port';
import { IMAGE_STORAGE } from '../src/storage/storage.tokens';
import { jpegWithExif, plainPng } from './support/image-fixtures';
import { createTestApp, TestApp } from './support/test-app';

interface Lot {
  id: string;
  version: number;
  status: string;
  photo_url: string | null;
  updated_at: string;
}

const HOUR = 60 * 60 * 1000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();
const SURPRISE_PHOTO_MAX = 5_242_880;

describe('Surprise lots: the pack photo (Slice 5)', () => {
  let t: TestApp;
  let venueId: string;
  let token: string;
  let otherToken: string;
  let menuItemId: string;
  let jpeg: Buffer;

  beforeAll(async () => {
    t = await createTestApp();
    jpeg = await jpegWithExif(2400, 1600);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    const otherVenue = await t.createVenue({ name: 'Інша кав’ярня' });
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId: otherVenue, login: 'cashier.petro', role: 'cashier' });
    token = (await t.login('cashier.olena')).access_token;
    otherToken = (await t.login('cashier.petro')).access_token;
    const category = await t.pool.query<{ id: string }>("INSERT INTO categories (venue_id, name) VALUES ($1, 'Випічка') RETURNING id", [venueId]);
    const item = await t.pool.query<{ id: string }>(
      "INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, allergens) VALUES ($1, $2, 'Круасан', 6000, '{gluten}') RETURNING id",
      [venueId, category.rows[0]?.id],
    );
    menuItemId = item.rows[0]?.id ?? '';
  });

  const bearer = (as = token): [string, string] => ['Authorization', `Bearer ${as}`];

  async function surprise(): Promise<Lot> {
    const body = { is_surprise: true, surprise_hint: 'Випічка', menu_item_ids: [menuItemId], quantity: 3, pickup_from: inHours(1), pickup_to: inHours(3) };
    return (await t.http().post('/v1/venue/lots').set(...bearer()).send(body).expect(201)).body as Lot;
  }

  const upload = (lotId: string, bytes: Buffer, contentType = 'image/jpeg', filename = 'photo.jpg', as = token) =>
    t
      .http()
      .put(`/v1/venue/lots/${lotId}/photo`)
      .set(...bearer(as))
      .attach('image', bytes, { filename, contentType });

  const photoKey = async (lotId: string): Promise<string | null> =>
    (await t.pool.query<{ photo_key: string | null }>('SELECT photo_key FROM lots WHERE id = $1', [lotId])).rows[0]?.photo_key ?? null;

  it('keeps a re-encoded JPEG without EXIF under a key of UUIDs only (TC-4.1, TC-15.15 – TC-15.17)', async () => {
    const lot = await surprise();
    const res = await upload(lot.id, jpeg, 'image/jpeg', '../../evil.php').expect(200);
    const body = res.body as Lot;
    expect(body.photo_url).toMatch(new RegExp(`^/v1/venue/lots/${lot.id}/photo\\?v=[0-9a-f-]{36}$`));
    expect(body.version).toBe(lot.version);
    expect(new Date(body.updated_at).getTime()).toBeGreaterThan(new Date(lot.updated_at).getTime());
    const key = await photoKey(lot.id);
    expect(key).toMatch(new RegExp(`^lot-photos/${venueId}/[0-9a-f-]{36}\\.jpg$`));
    expect(key).not.toContain('evil');

    const photo = await t.http().get(body.photo_url ?? '').set(...bearer()).buffer(true).expect(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');
    expect(photo.headers['x-content-type-options']).toBe('nosniff');
    const meta = await sharp(photo.body as Buffer).metadata();
    expect(meta.exif).toBeUndefined();
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(1024);
  });

  it('takes PNG and WebP too, by their bytes (TC-4.2, TC-4.3)', async () => {
    const lot = await surprise();
    await upload(lot.id, await plainPng(), 'image/png', 'a.png').expect(200);
    const webp = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#40a080' } }).webp().toBuffer();
    await upload(lot.id, webp, 'image/webp', 'a.webp').expect(200);
  });

  it('refuses a fake photo with 400 and a file over 5 MB with 413, keeping no file (TC-4.4 – TC-4.6, TC-15.18)', async () => {
    const lot = await surprise();
    const fake = await upload(lot.id, Buffer.from('<?php echo 1; ?>'), 'image/jpeg').expect(400);
    expect((fake.body as { code: string }).code).toBe('INVALID_IMAGE');
    const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
    await upload(lot.id, gif, 'image/gif', 'a.gif').expect(400);
    const big = await upload(lot.id, Buffer.alloc(SURPRISE_PHOTO_MAX + 1, 0xff), 'image/jpeg').expect(413);
    expect(big.body).toMatchObject({ code: 'IMAGE_TOO_LARGE', details: { max_bytes: SURPRISE_PHOTO_MAX } });
    expect(await photoKey(lot.id)).toBeNull();
  });

  it('replaces the photo, removes the old file and answers 404 to the old address (TC-4.8, TC-4.9, PRD 4.14.4)', async () => {
    const lot = await surprise();
    const first = (await upload(lot.id, jpeg).expect(200)).body as Lot;
    const firstKey = await photoKey(lot.id);
    const second = (await upload(lot.id, await plainPng()).expect(200)).body as Lot;
    expect(second.photo_url).not.toBe(first.photo_url);
    const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
    expect(await storage.get(firstKey ?? '')).toBeNull();
    await t.http().get(first.photo_url ?? '').set(...bearer()).expect(404);
    await t.http().get(second.photo_url ?? '').set(...bearer()).expect(200);
  });

  it('takes a photo for a draft or active lot, not for a lot from the menu (TC-4.10, TC-4.11, audit В1)', async () => {
    const lot = await surprise();
    await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer()).expect(200);
    await upload(lot.id, jpeg).expect(200);
    await t.http().post(`/v1/venue/lots/${lot.id}/withdraw`).set(...bearer()).expect(200);
    await upload(lot.id, jpeg).expect(409);

    const plain = (
      await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer())
        .send({ name: 'Круасан', base_price_minor: 4500, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) })
        .expect(201)
    ).body as Lot;
    expect(plain.photo_url).toBeNull();
    // A lot outside the menu has its own photo (audit В1); a lot from the menu keeps the menu item's photo.
    await upload(plain.id, jpeg).expect(200);
    const fromMenu = (
      await t
        .http()
        .post('/v1/venue/lots')
        .set(...bearer())
        .send({ menu_item_id: menuItemId, name: 'Круасан', base_price_minor: 4500, quantity: 2, pickup_from: inHours(1), pickup_to: inHours(3) })
        .expect(201)
    ).body as Lot;
    await upload(fromMenu.id, jpeg).expect(409);
  });

  it('keeps photos to their own venue (TC-9.3, TC-9.8, TC-15.19)', async () => {
    const lot = await surprise();
    const own = (await upload(lot.id, jpeg).expect(200)).body as Lot;
    await upload(lot.id, jpeg, 'image/jpeg', 'x.jpg', otherToken).expect(404);
    await t.http().get(own.photo_url ?? '').set(...bearer(otherToken)).expect(404);
    await t.http().get(own.photo_url ?? '').expect(401);
    await upload('0193a0c2-0000-7000-8000-000000000000', jpeg).expect(404);
    await upload('not-a-uuid', jpeg).expect(400);
    await t.http().get(`/v1/venue/lots/${lot.id}/photo`).set(...bearer()).expect(400);
  });

  it('answers 503 and keeps the lot unchanged when the storage fails (TC-4.13)', async () => {
    const lot = await surprise();
    const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
    const spy = jest.spyOn(storage, 'put').mockRejectedValueOnce(new Error('minio down'));
    try {
      const res = await upload(lot.id, jpeg).expect(503);
      expect((res.body as { code: string }).code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      spy.mockRestore();
    }
    expect(await photoKey(lot.id)).toBeNull();
  });

  it('removes the new file when the lot cannot take it (TC-4.14)', async () => {
    const lot = await surprise();
    await t.http().post(`/v1/venue/lots/${lot.id}/publish`).set(...bearer()).expect(200);
    await t.http().post(`/v1/venue/lots/${lot.id}/withdraw`).set(...bearer()).expect(200);
    const storage = t.app.get<ImageStoragePort>(IMAGE_STORAGE);
    const put = jest.spyOn(storage, 'put');
    const del = jest.spyOn(storage, 'delete');
    try {
      await upload(lot.id, jpeg).expect(409);
      const written = put.mock.calls[0]?.[0];
      expect(written).toBeDefined();
      expect(del).toHaveBeenCalledWith(written);
    } finally {
      put.mockRestore();
      del.mockRestore();
    }
  });
});
