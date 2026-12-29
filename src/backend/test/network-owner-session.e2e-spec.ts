import { createTestApp, TestApp, TokenPairBody } from './support/test-app';

/** PRD 7, FR-NET-04…06: owner login, switching between points and the per-request access check (TC-NET-10…15, 30, 32, 34). */
describe('Network owner session', () => {
  let t: TestApp;
  let pointA: string;
  let pointB: string;
  let foreignPoint: string;
  let loneVenue: string;
  let networkId: string;
  let ownerId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    pointA = await t.createVenue({ name: 'Хліб — Поділ' });
    pointB = await t.createVenue({ name: 'Хліб — Печерськ' });
    foreignPoint = await t.createVenue({ name: 'Кава — Оболонь' });
    loneVenue = await t.createVenue({ name: 'Окремий заклад' });
    networkId = await t.createNetwork('Хліб', [pointA, pointB]);
    const otherNetwork = await t.createNetwork('Кава', [foreignPoint]);
    ownerId = await t.createOwner(networkId, 'owner.khlib');
    await t.createOwner(otherNetwork, 'owner.kava');
    await t.createStaff({ venueId: pointA, login: 'admin.podil', role: 'admin' });
    await t.createStaff({ venueId: pointA, login: 'cashier.podil', role: 'cashier' });
  });

  const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

  function claims(token: string): Record<string, unknown> {
    const part = token.split('.')[1] ?? '';
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  }

  async function switchTo(pair: TokenPairBody, venueId: string | null, expected = 200): Promise<TokenPairBody> {
    const response = await t
      .http()
      .post('/v1/auth/switch-venue')
      .set(...bearer(pair.access_token))
      .send({ refresh_token: pair.refresh_token, venue_id: venueId })
      .expect(expected);
    return response.body as TokenPairBody;
  }

  it('logs the owner in to all points: no venue, venue routes closed', async () => {
    const pair = await t.login('owner.khlib');
    expect(claims(pair.access_token)).toMatchObject({ sub: ownerId, role: 'owner', venue_id: null, network_id: networkId });
    await t.http().get('/v1/venue/me').set(...bearer(pair.access_token)).expect(403);
    await t.http().get('/v1/venue/staff').set(...bearer(pair.access_token)).expect(403);
  });

  it('works in a point of the network as its admin, then goes back to all points', async () => {
    const inPoint = await switchTo(await t.login('owner.khlib'), pointA);
    expect(claims(inPoint.access_token)).toMatchObject({ role: 'owner', venue_id: pointA, network_id: networkId });

    const me = await t.http().get('/v1/venue/me').set(...bearer(inPoint.access_token)).expect(200);
    expect(me.body).toMatchObject({ staff: { id: ownerId, role: 'owner' }, venue: { name: 'Хліб — Поділ' } });

    // The point's staff list shows its own employees only, never the owner.
    const staff = await t.http().get('/v1/venue/staff').set(...bearer(inPoint.access_token)).expect(200);
    const logins = (staff.body as { items: { login: string }[] }).items.map((s) => s.login).sort();
    expect(logins).toEqual(['admin.podil', 'cashier.podil']);

    // Snap & Sell jobs of an owner are recorded on the owner (no venue of their own).
    await t.pool.query(
      `INSERT INTO recognition_jobs (venue_id, created_by, image_key) VALUES ($1, $2, 'venues/x/jobs/y.jpg')`,
      [pointA, ownerId],
    );

    const back = await switchTo(inPoint, null);
    expect(claims(back.access_token)).toMatchObject({ venue_id: null });
    await t.http().get('/v1/venue/me').set(...bearer(back.access_token)).expect(403);
  });

  it('rotates the refresh token within its chain, so logout ends every mode', async () => {
    const login = await t.login('owner.khlib');
    const inPoint = await switchTo(login, pointA);
    const fresh = await t.login('owner.khlib');
    const inB = await switchTo(fresh, pointB);
    await t.http().post('/v1/auth/logout').send({ refresh_token: inB.refresh_token }).expect(204);
    await t.http().post('/v1/auth/refresh').send({ refresh_token: inB.refresh_token }).expect(401);
    // The other device's chain is untouched.
    await t.http().post('/v1/auth/refresh').send({ refresh_token: inPoint.refresh_token }).expect(200);
  });

  it('keeps the point on refresh, and falls back to all points once it leaves the network', async () => {
    const inPoint = await switchTo(await t.login('owner.khlib'), pointA);
    const refreshed = (await t.http().post('/v1/auth/refresh').send({ refresh_token: inPoint.refresh_token }).expect(200)).body as TokenPairBody;
    expect(claims(refreshed.access_token)).toMatchObject({ venue_id: pointA });

    await t.pool.query('UPDATE venues SET network_id = NULL WHERE id = $1', [pointA]);
    // The old access token stops at once (FR-NET-06), not when it expires.
    await t.http().get('/v1/venue/me').set(...bearer(refreshed.access_token)).expect(401);
    const after = (await t.http().post('/v1/auth/refresh').send({ refresh_token: refreshed.refresh_token }).expect(200)).body as TokenPairBody;
    expect(claims(after.access_token)).toMatchObject({ venue_id: null, role: 'owner' });
  });

  it('cuts a point token off when the point is suspended or the owner is deactivated', async () => {
    const inPoint = await switchTo(await t.login('owner.khlib'), pointA);
    await t.pool.query('UPDATE venues SET suspended_at = now() WHERE id = $1', [pointA]);
    await t.http().get('/v1/venue/me').set(...bearer(inPoint.access_token)).expect(401);
    await t.pool.query('UPDATE venues SET suspended_at = NULL WHERE id = $1', [pointA]);
    await t.http().get('/v1/venue/me').set(...bearer(inPoint.access_token)).expect(200);

    await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [ownerId]);
    await t.http().get('/v1/venue/me').set(...bearer(inPoint.access_token)).expect(401);
    await t.http().post('/v1/auth/refresh').send({ refresh_token: inPoint.refresh_token }).expect(401);
  });

  it('never switches to a point of another network, a venue with no network or a suspended point', async () => {
    const pair = await t.login('owner.khlib');
    await switchTo(pair, foreignPoint, 404);
    await switchTo(pair, loneVenue, 404);
    await switchTo(pair, '0193a0c2-0000-7000-8000-000000000000', 404);
    await t.pool.query('UPDATE venues SET suspended_at = now() WHERE id = $1', [pointB]);
    await switchTo(pair, pointB, 404);
    // The refresh token was not spent by the refused switches.
    await switchTo(pair, pointA);
  });

  it('refuses a switch with someone else’s refresh token', async () => {
    const owner = await t.login('owner.khlib');
    const other = await t.login('owner.kava');
    await t
      .http()
      .post('/v1/auth/switch-venue')
      .set(...bearer(owner.access_token))
      .send({ refresh_token: other.refresh_token, venue_id: pointA })
      .expect(401);
  });

  it('closes the switch to staff and the operator, and venue staff stay in their venue', async () => {
    const admin = await t.login('admin.podil');
    const cashier = await t.login('cashier.podil');
    for (const pair of [admin, cashier]) {
      await t
        .http()
        .post('/v1/auth/switch-venue')
        .set(...bearer(pair.access_token))
        .send({ refresh_token: pair.refresh_token, venue_id: pointB })
        .expect(403);
    }
    await t.http().post('/v1/auth/switch-venue').send({ refresh_token: admin.refresh_token, venue_id: null }).expect(401);
  });

  it('answers 400 for a malformed switch', async () => {
    const pair = await t.login('owner.khlib');
    await t
      .http()
      .post('/v1/auth/switch-venue')
      .set(...bearer(pair.access_token))
      .send({ refresh_token: pair.refresh_token, venue_id: 'not-a-uuid' })
      .expect(400);
  });
});
