import { createHash, randomBytes } from 'node:crypto';
import { Pool, PoolClient } from 'pg';

/** Key prefix: makes a leaked key easy to recognise in logs and secret scanners. */
const KEY_PREFIX = 'b2b_';
const KEY_BYTES = 32;

/** The B2C module calling a `/v1/lots/*` or `/v1/orders/*` route, set by ApiKeyGuard. */
export interface ApiClient {
  keyId: string;
}

/** Only SHA-256 of the key is stored (SRS-FUN-35); lookup is by hash. */
export function hashApiKey(key: string): Buffer {
  return createHash('sha256').update(key, 'utf8').digest();
}

export function generateApiKey(): string {
  return `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString('base64url')}`;
}

/** Id of the active key with this value, or null for an unknown or revoked key. */
export async function findActiveApiKeyId(db: Pool | PoolClient, key: string): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    'SELECT id FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL',
    [hashApiKey(key)],
  );
  return result.rows[0]?.id ?? null;
}
