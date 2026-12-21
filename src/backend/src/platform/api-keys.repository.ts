import { Pool } from 'pg';
import { generateApiKey, hashApiKey } from '../auth/api-keys';
import { withTransaction } from '../database/transaction';
import { Queryable } from '../users/users.repository';

/** Two keys may be active at once, so the B2C module can switch to a new key before the old one is revoked. */
export const MAX_ACTIVE_KEYS = 2;
export const API_KEY_NAME_MAX = 100;

export interface ApiKeyInfo {
  id: string;
  name: string;
  createdAt: Date;
  revokedAt: Date | null;
}

export interface CreatedApiKey extends ApiKeyInfo {
  /** The only moment the value exists outside the B2C module's settings: only its SHA-256 is stored. */
  key: string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  created_at: Date;
  revoked_at: Date | null;
}

function toInfo(row: ApiKeyRow): ApiKeyInfo {
  return { id: row.id, name: row.name, createdAt: row.created_at, revokedAt: row.revoked_at };
}

/** B2C API keys, shared by the CLI (`npm run apikey:*`) and the operator's API. Names must be validated by the caller. */
export const apiKeysRepository = {
  /** 'limit' when MAX_ACTIVE_KEYS keys are already active. */
  async create(pool: Pool, name: string): Promise<CreatedApiKey | 'limit'> {
    const key = generateApiKey();
    return withTransaction(pool, async (client) => {
      // Serialises concurrent key creation so the limit cannot be exceeded.
      await client.query('LOCK TABLE api_keys IN SHARE ROW EXCLUSIVE MODE');
      const active = await client.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM api_keys WHERE revoked_at IS NULL',
      );
      if ((active.rows[0]?.count ?? 0) >= MAX_ACTIVE_KEYS) return 'limit';
      const result = await client.query<ApiKeyRow>(
        'INSERT INTO api_keys (name, key_hash) VALUES ($1, $2) RETURNING id, name, created_at, revoked_at',
        [name, hashApiKey(key)],
      );
      const row = result.rows[0];
      if (!row) throw new Error('API key was not created');
      return { ...toInfo(row), key };
    });
  },

  /** 'revoked' now, 'already' when it was revoked before, 'missing' when there is no such key. */
  async revoke(db: Queryable, id: string): Promise<'revoked' | 'already' | 'missing'> {
    const result = await db.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
    if (result.rowCount === 1) return 'revoked';
    const found = await db.query('SELECT 1 FROM api_keys WHERE id = $1', [id]);
    return found.rowCount === 1 ? 'already' : 'missing';
  },

  async find(db: Queryable, id: string): Promise<ApiKeyInfo | undefined> {
    const result = await db.query<ApiKeyRow>('SELECT id, name, created_at, revoked_at FROM api_keys WHERE id = $1', [id]);
    const row = result.rows[0];
    return row ? toInfo(row) : undefined;
  },

  async list(db: Queryable): Promise<ApiKeyInfo[]> {
    const result = await db.query<ApiKeyRow>(
      'SELECT id, name, created_at, revoked_at FROM api_keys ORDER BY created_at, id',
    );
    return result.rows.map(toInfo);
  },
};
