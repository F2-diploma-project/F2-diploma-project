import { createTestApp, TestApp } from './support/test-app';

interface ErrorBody {
  code: string;
  details?: { fields?: { field: string }[] };
}

describe('«Знижка до закриття» settings (PRD 6, FR-CD-01/02)', () => {
  let t: TestApp;
  let cashierToken: string;
  let adminToken: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    const venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    cashierToken = (await t.login('cashier.olena')).access_token;
    adminToken = (await t.login('admin.maria')).access_token;
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];
  const get = (token = adminToken) => t.http().get('/v1/venue/closing-discount').set(...bearer(token));
  const put = (body: unknown, token = adminToken) =>
    t.http().put('/v1/venue/closing-discount').set(...bearer(token)).send(body as object);

  it('is off with no steps by default', async () => {
    expect((await get().expect(200)).body).toEqual({ enabled: false, steps: [] });
  });

  it('saves the schedule and returns it ordered by time (TC-1.1)', async () => {
    const body = { enabled: true, steps: [{ starts_at: '21:00', percent: 50 }, { starts_at: '20:00', percent: 30 }] };
    const expected = { enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] };

    expect((await put(body).expect(200)).body).toEqual(expected);
    expect((await get().expect(200)).body).toEqual(expected);
  });

  it('replaces the whole schedule, and keeps steps when switched off', async () => {
    await put({ enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] }).expect(200);

    const off = await put({ enabled: false, steps: [{ starts_at: '19:30', percent: 20 }] }).expect(200);

    expect(off.body).toEqual({ enabled: false, steps: [{ starts_at: '19:30', percent: 20 }] });
  });

  it.each([
    [{ enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '20:00', percent: 40 }] }, 'steps[1].starts_at'],
    [{ enabled: true, steps: [{ starts_at: '24:00', percent: 30 }] }, 'steps[0].starts_at'],
    [{ enabled: true, steps: [{ starts_at: '20:00', percent: 75 }] }, 'steps[0].percent'],
    [{ enabled: true, steps: [{ starts_at: '20:00', percent: 50 }, { starts_at: '21:00', percent: 40 }] }, 'steps[1].percent'],
  ])('rejects %j with 400 at %s and changes nothing (TC-1.2)', async (body, field) => {
    const response = await put(body).expect(400);

    const error = response.body as ErrorBody;
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details?.fields?.map((f) => f.field)).toContain(field);
    expect((await get().expect(200)).body).toEqual({ enabled: false, steps: [] });
  });

  it('rejects four steps and a missing flag with 400', async () => {
    const four = ['18:00', '19:00', '20:00', '21:00'].map((startsAt, i) => ({ starts_at: startsAt, percent: 10 + i * 10 }));
    await put({ enabled: true, steps: four }).expect(400);
    await put({ steps: [] }).expect(400);
  });

  it('requires a token and refuses a cashier with 403 (TC-1.3, TC-1.4)', async () => {
    await t.http().get('/v1/venue/closing-discount').expect(401);
    expect(((await get(cashierToken).expect(403)).body as ErrorBody).code).toBe('FORBIDDEN');
    await put({ enabled: true, steps: [] }, cashierToken).expect(403);
  });
});
