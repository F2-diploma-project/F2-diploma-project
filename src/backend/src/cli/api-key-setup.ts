import { Pool } from 'pg';
import { generateApiKey, hashApiKey } from '../auth/api-keys';
import { withTransaction } from '../database/transaction';
import { SetupError } from './staff-setup';

/** Two keys may be active at once, so the B2C module can switch to a new key before the old one is revoked. */
export const MAX_ACTIVE_KEYS = 2;
const NAME_MAX = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CreatedApiKey {
  id: string;
  /** The only moment the value exists outside the B2C module's .env: it is not stored. */
  key: string;
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  createdAt: Date;
  revokedAt: Date | null;
}

export async function createApiKey(pool: Pool, rawName: string): Promise<CreatedApiKey> {
  const name = rawName.trim();
  if (name.length < 1 || name.length > NAME_MAX) {
    throw new SetupError(`Назва ключа має містити від 1 до ${String(NAME_MAX)} символів.`);
  }
  const key = generateApiKey();
  const id = await withTransaction(pool, async (client) => {
    // Serialises concurrent key creation so the limit cannot be exceeded.
    await client.query('LOCK TABLE api_keys IN SHARE ROW EXCLUSIVE MODE');
    const active = await client.query<{ count: string }>(
      'SELECT count(*) AS count FROM api_keys WHERE revoked_at IS NULL',
    );
    if (Number(active.rows[0]?.count ?? 0) >= MAX_ACTIVE_KEYS) {
      throw new SetupError(
        `Уже діють ${String(MAX_ACTIVE_KEYS)} ключі. Спершу відкличте старий: npm run apikey:revoke -- --id <id>.`,
      );
    }
    const result = await client.query<{ id: string }>(
      'INSERT INTO api_keys (name, key_hash) VALUES ($1, $2) RETURNING id',
      [name, hashApiKey(key)],
    );
    const row = result.rows[0];
    if (!row) throw new Error('API key was not created');
    return row.id;
  });
  return { id, key };
}

export async function revokeApiKey(pool: Pool, id: string): Promise<void> {
  if (!UUID.test(id)) throw new SetupError('Ідентифікатор ключа має бути UUID.');
  const result = await pool.query(
    'UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
    [id],
  );
  if (result.rowCount !== 1) throw new SetupError('Активного ключа з таким ідентифікатором немає.');
}

export async function listApiKeys(pool: Pool): Promise<ApiKeyInfo[]> {
  const result = await pool.query<{ id: string; name: string; created_at: Date; revoked_at: Date | null }>(
    'SELECT id, name, created_at, revoked_at FROM api_keys ORDER BY created_at, id',
  );
  return result.rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, revokedAt: row.revoked_at }));
}
