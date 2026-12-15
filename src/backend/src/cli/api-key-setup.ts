import { Pool } from 'pg';
import {
  API_KEY_NAME_MAX,
  ApiKeyInfo,
  apiKeysRepository,
  MAX_ACTIVE_KEYS,
} from '../platform/api-keys.repository';
import { SetupError } from './staff-setup';

export { MAX_ACTIVE_KEYS };
export type { ApiKeyInfo };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CreatedApiKey {
  id: string;
  /** The only moment the value exists outside the B2C module's .env: it is not stored. */
  key: string;
}

export async function createApiKey(pool: Pool, rawName: string): Promise<CreatedApiKey> {
  const name = rawName.trim();
  if (name.length < 1 || name.length > API_KEY_NAME_MAX) {
    throw new SetupError(`Назва ключа має містити від 1 до ${String(API_KEY_NAME_MAX)} символів.`);
  }
  const created = await apiKeysRepository.create(pool, name);
  if (created === 'limit') {
    throw new SetupError(
      `Уже діють ${String(MAX_ACTIVE_KEYS)} ключі. Спершу відкличте старий: npm run apikey:revoke -- --id <id>.`,
    );
  }
  return { id: created.id, key: created.key };
}

export async function revokeApiKey(pool: Pool, id: string): Promise<void> {
  if (!UUID.test(id)) throw new SetupError('Ідентифікатор ключа має бути UUID.');
  if ((await apiKeysRepository.revoke(pool, id)) !== 'revoked') {
    throw new SetupError('Активного ключа з таким ідентифікатором немає.');
  }
}

export function listApiKeys(pool: Pool): Promise<ApiKeyInfo[]> {
  return apiKeysRepository.list(pool);
}
