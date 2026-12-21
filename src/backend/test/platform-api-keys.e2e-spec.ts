import { PasswordHasher } from '../src/auth/password-hasher';
import { createApiKey, listApiKeys } from '../src/cli/api-key-setup';
import { createOperator } from '../src/platform/platform-setup';
import { createTestApp, TestApp } from './support/test-app';

const OPERATOR_PASSWORD = 'operator-secret-pass';

interface ApiKeyBody {
  id: string;
  name: string;
  created_at: string;
  revoked_at: string | null;
  key?: string;
}

describe('Platform operator: API keys of the buyers app', () => {
  let t: TestApp;
  let operator: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    await createOperator(t.pool, t.app.get(PasswordHasher), {
      login: 'operator.ira',
      displayName: 'Ірина',
      password: OPERATOR_PASSWORD,
    });
    operator = (await t.login('operator.ira', OPERATOR_PASSWORD)).access_token;
  });

  const asOperator = (): [string, string] => ['Authorization', `Bearer ${operator}`];

  function create(name: string) {
    return t.http().post('/v1/platform/api-keys').set(...asOperator()).send({ name });
  }

  it('creates a key that works for the B2C feed and is shown only in the create response', async () => {
    const response = await create('Застосунок покупців').expect(201);
    const body = response.body as ApiKeyBody;
    expect(body).toMatchObject({ name: 'Застосунок покупців', revoked_at: null });
    expect(body.key).toMatch(/\S{20,}/);

    await t.http().get('/v1/lots/feed').set('X-API-Key', body.key ?? '').expect(200);

    const list = await t.http().get('/v1/platform/api-keys').set(...asOperator()).expect(200);
    const items = (list.body as { items: ApiKeyBody[] }).items;
    expect(items).toEqual([expect.objectContaining({ id: body.id, name: 'Застосунок покупців', revoked_at: null })]);
    expect(JSON.stringify(list.body)).not.toContain(body.key);
    expect(JSON.stringify(list.body)).not.toMatch(/hash|"key"/i);
  });

  it('revokes a key: the next B2C request is 401, a repeated revoke changes nothing', async () => {
    const created = (await create('Застосунок покупців').expect(201)).body as ApiKeyBody;

    const revoked = await t.http().post(`/v1/platform/api-keys/${created.id}/revoke`).set(...asOperator()).expect(200);
    expect((revoked.body as ApiKeyBody).revoked_at).not.toBeNull();
    await t.http().get('/v1/lots/feed').set('X-API-Key', created.key ?? '').expect(401);

    await t.http().post(`/v1/platform/api-keys/${created.id}/revoke`).set(...asOperator()).expect(200);
  });

  it('answers 409 API_KEY_LIMIT_REACHED for a third active key', async () => {
    await create('Перший').expect(201);
    await create('Другий').expect(201);
    const third = await create('Третій').expect(409);
    expect((third.body as { code: string }).code).toBe('API_KEY_LIMIT_REACHED');
  });

  it('answers 400 for a bad name or id, 404 for an unknown key', async () => {
    await create(' ').expect(400);
    await create('х'.repeat(101)).expect(400);
    await t.http().post('/v1/platform/api-keys/not-a-uuid/revoke').set(...asOperator()).expect(400);
    await t
      .http()
      .post('/v1/platform/api-keys/0193a0c2-0000-7000-8000-000000000000/revoke')
      .set(...asOperator())
      .expect(404);
  });

  it('shares keys with the CLI', async () => {
    const fromCli = await createApiKey(t.pool, 'Із терміналу');
    const list = await t.http().get('/v1/platform/api-keys').set(...asOperator()).expect(200);
    expect((list.body as { items: ApiKeyBody[] }).items.map((k) => k.id)).toEqual([fromCli.id]);

    await create('Із застосунку').expect(201);
    expect((await listApiKeys(t.pool)).map((k) => k.name)).toEqual(['Із терміналу', 'Із застосунку']);
  });

  it('is closed to venue staff', async () => {
    const venueId = await t.createVenue();
    await t.createStaff({ venueId, login: 'admin.a', role: 'admin' });
    const admin = await t.login('admin.a');
    await t.http().get('/v1/platform/api-keys').set('Authorization', `Bearer ${admin.access_token}`).expect(403);
    await t
      .http()
      .post('/v1/platform/api-keys')
      .set('Authorization', `Bearer ${admin.access_token}`)
      .send({ name: 'x' })
      .expect(403);
  });
});
