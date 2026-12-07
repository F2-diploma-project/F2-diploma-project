import { createHash } from 'node:crypto';
import { createApiKey, listApiKeys, revokeApiKey } from '../src/cli/api-key-setup';
import { SetupError } from '../src/cli/staff-setup';
import { createTestApp, TestApp } from './support/test-app';

describe('B2C API keys (CLI)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
  });

  it('creates a random key, stores only its SHA-256 and shows the value once', async () => {
    const created = await createApiKey(t.pool, 'b2c-module');

    expect(created.key).toMatch(/^b2b_[A-Za-z0-9_-]{43}$/);
    const rows = await t.pool.query<{ name: string; key_hash: Buffer; revoked_at: Date | null }>(
      'SELECT name, key_hash, revoked_at FROM api_keys WHERE id = $1',
      [created.id],
    );
    expect(rows.rows).toEqual([
      { name: 'b2c-module', key_hash: createHash('sha256').update(created.key).digest(), revoked_at: null },
    ]);
  });

  it('creates a different key each time', async () => {
    const first = await createApiKey(t.pool, 'b2c-module');
    const second = await createApiKey(t.pool, 'b2c-module-next');

    expect(first.key).not.toBe(second.key);
  });

  it('allows at most two active keys at a time (rotation without downtime)', async () => {
    const first = await createApiKey(t.pool, 'b2c-module');
    await createApiKey(t.pool, 'b2c-module-next');

    await expect(createApiKey(t.pool, 'third')).rejects.toThrow(SetupError);

    await revokeApiKey(t.pool, first.id);
    await expect(createApiKey(t.pool, 'third')).resolves.toMatchObject({ key: expect.any(String) as string });
  });

  it('rejects an empty or too long name', async () => {
    await expect(createApiKey(t.pool, ' ')).rejects.toThrow(SetupError);
    await expect(createApiKey(t.pool, 'х'.repeat(101))).rejects.toThrow(SetupError);
  });

  it('revokes a key once; an unknown or already revoked key is reported', async () => {
    const created = await createApiKey(t.pool, 'b2c-module');

    await revokeApiKey(t.pool, created.id);

    await expect(revokeApiKey(t.pool, created.id)).rejects.toThrow(SetupError);
    await expect(revokeApiKey(t.pool, '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e')).rejects.toThrow(SetupError);
    await expect(revokeApiKey(t.pool, 'not-a-uuid')).rejects.toThrow(SetupError);
  });

  it('lists keys without their values', async () => {
    const created = await createApiKey(t.pool, 'b2c-module');
    await revokeApiKey(t.pool, created.id);
    await createApiKey(t.pool, 'b2c-module-next');

    const keys = await listApiKeys(t.pool);

    expect(keys.map((key) => [key.name, key.revokedAt === null])).toEqual([
      ['b2c-module', false],
      ['b2c-module-next', true],
    ]);
    expect(Object.keys(keys[0] ?? {}).sort()).toEqual(['createdAt', 'id', 'name', 'revokedAt']);
  });
});
