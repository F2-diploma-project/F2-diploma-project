import { PasswordHasher } from '../src/auth/password-hasher';
import { createApiKey } from '../src/cli/api-key-setup';
import { createOperator } from '../src/platform/platform-setup';
import { createTestApp, TestApp } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';

interface VenueBody {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone: string;
  version: number;
}

interface FeedBody {
  items: { id: string; venue: { name: string; address: string } }[];
  server_time: string;
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

describe('Platform operator: edit a venue', () => {
  let t: TestApp;
  let venueId: string;
  let operator: string;
  let apiKey: string;

  beforeAll(async () => {
    t = await createTestApp();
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
    apiKey = (await createApiKey(t.pool, 'b2c-module')).key;
  });

  const asOperator = (): [string, string] => ['Authorization', `Bearer ${operator}`];

  function edit(body: Record<string, unknown>, id = venueId) {
    return t.http().patch(`/v1/platform/venues/${id}`).set(...asOperator()).send(body);
  }

  async function current(): Promise<VenueBody> {
    return (await t.http().get(`/v1/platform/venues/${venueId}`).set(...asOperator()).expect(200)).body as VenueBody;
  }

  async function publishedLot(): Promise<string> {
    const result = await t.pool.query<{ id: string }>(
      `INSERT INTO lots (venue_id, name, base_price_minor, quantity, pickup_from, pickup_to, status, published_at)
       VALUES ($1, 'Круасан', 2700, 3, now() - interval '1 hour', now() + interval '3 hours', 'active', now())
       RETURNING id`,
      [venueId],
    );
    return result.rows[0]?.id ?? '';
  }

  it('starts at version 1 and changes the given fields, bumping the version', async () => {
    const before = await current();
    expect(before.version).toBe(1);

    const response = await edit({
      version: 1,
      name: 'Пекарня «Жито» на Подолі',
      address: 'вул. Сагайдачного, 10, Київ',
      latitude: 50.4633,
      longitude: 30.5195,
      timezone: 'Europe/Chisinau',
    }).expect(200);

    expect(response.body).toMatchObject({
      id: venueId,
      name: 'Пекарня «Жито» на Подолі',
      address: 'вул. Сагайдачного, 10, Київ',
      latitude: 50.4633,
      longitude: 30.5195,
      timezone: 'Europe/Chisinau',
      version: 2,
    });
    expect((response.body as { admins: unknown[] }).admins).toEqual([]);
  });

  it('lets B2C clients with updated_since see the new venue name on its lots', async () => {
    const lotId = await publishedLot();
    const feed = (await t.http().get('/v1/lots/feed').set('X-API-Key', apiKey).expect(200)).body as FeedBody;
    await pause();

    await edit({ version: 1, name: 'Пекарня «Колосок»' }).expect(200);

    const delta = (
      await t
        .http()
        .get(`/v1/lots/feed?updated_since=${encodeURIComponent(feed.server_time)}`)
        .set('X-API-Key', apiKey)
        .expect(200)
    ).body as FeedBody;
    expect(delta.items.map((lot) => [lot.id, lot.venue.name])).toEqual([[lotId, 'Пекарня «Колосок»']]);
  });

  it('leaves the lots alone when only the time zone changes', async () => {
    const lotId = await publishedLot();
    const before = await t.pool.query<{ updated_at: Date }>('SELECT updated_at FROM lots WHERE id = $1', [lotId]);
    await pause();

    await edit({ version: 1, timezone: 'Europe/Warsaw' }).expect(200);

    const after = await t.pool.query<{ updated_at: Date }>('SELECT updated_at FROM lots WHERE id = $1', [lotId]);
    expect(after.rows[0]?.updated_at.getTime()).toBe(before.rows[0]?.updated_at.getTime());
  });

  it('answers 409 VERSION_CONFLICT for a stale version and changes nothing', async () => {
    await edit({ version: 1, name: 'Перша зміна' }).expect(200);

    const stale = await edit({ version: 1, name: 'Друга зміна' }).expect(409);
    expect(stale.body).toMatchObject({ code: 'VERSION_CONFLICT', details: { expected: 1, actual: 2 } });
    expect((await current()).name).toBe('Перша зміна');
  });

  it.each([
    ['missing version', { name: 'X' }],
    ['no field to change', { version: 1 }],
    ['empty name', { version: 1, name: ' ' }],
    ['latitude out of range', { version: 1, latitude: 91 }],
    ['unknown time zone', { version: 1, timezone: 'Mars/Base' }],
    ['unknown field', { version: 1, owner: 'x' }],
  ])('answers 400 for %s', async (_case, body) => {
    await edit(body).expect(400);
  });

  it('answers 404 for an unknown venue, 400 for a malformed id, 403 for staff', async () => {
    await edit({ version: 1, name: 'X' }, '0193a0c2-0000-7000-8000-000000000000').expect(404);
    await edit({ version: 1, name: 'X' }, 'not-a-uuid').expect(400);
    await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
    const admin = await t.login('admin.a');
    await t
      .http()
      .patch(`/v1/platform/venues/${venueId}`)
      .set('Authorization', `Bearer ${admin.access_token}`)
      .send({ version: 1, name: 'X' })
      .expect(403);
  });
});
