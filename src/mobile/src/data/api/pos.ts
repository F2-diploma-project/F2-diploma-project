/** Каса поверх клієнта API — той самий інтерфейс, що й у заглушки (`mockStore.ts`). Контракт — `docs/api/openapi.yaml`. */
import { PosError, type PosConnection, type PosImportRun, type PosService } from '../pos';
import { ApiRequestError, type ApiClient } from './client';

const PATH = '/v1/venue/pos-connection';

/** Поля помилки `400 VALIDATION_ERROR`: `details.fields: [{ field, issue }]` (контракт `BadRequest`). */
function invalidFields(details: Record<string, unknown> | undefined): { field: unknown; issue: unknown }[] {
  const fields = details?.fields;
  return Array.isArray(fields) ? fields.filter((f): f is { field: unknown; issue: unknown } => typeof f === 'object' && f !== null) : [];
}

function validationError(details: Record<string, unknown> | undefined): PosError {
  const fields = invalidFields(details);
  if (fields.some((f) => f.field === 'account' && f.issue === 'account_mismatch')) return new PosError('ACCOUNT_MISMATCH');
  if (fields.some((f) => f.field === 'token')) return new PosError('TOKEN_REJECTED');
  return new PosError('VALIDATION');
}

function toPosError(e: unknown): PosError {
  if (e instanceof ApiRequestError) {
    if (e.status === 400) return validationError(e.details);
    if (e.status === 403) return new PosError('FORBIDDEN');
    if (e.status === 409) return new PosError('ACCOUNT_TAKEN');
    if (e.status === 503) return new PosError('UNAVAILABLE');
  }
  return new PosError('NETWORK');
}

async function posCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toPosError(e);
  }
}

export function createApiPosService(client: ApiClient): PosService {
  return {
    get: () =>
      posCall(async () => {
        try {
          return await client.get<PosConnection>(PATH);
        } catch (e) {
          // Каса не підключена.
          if (e instanceof ApiRequestError && e.status === 404) return null;
          throw e;
        }
      }),
    connect: ({ account, token }) => posCall(() => client.request<PosConnection>('PUT', PATH, { account, token })),
    updateSettings: (patch) => posCall(() => client.request<PosConnection>('PUT', PATH, patch)),
    disconnect: () => posCall(async () => {
      await client.request<unknown>('DELETE', PATH);
    }),
    listImports: () => posCall(async () => (await client.get<{ items: PosImportRun[] }>(`${PATH}/imports`)).items),
    importNow: () => posCall(async () => {
      const { id } = await client.request<{ id: string }>('POST', `${PATH}/imports`);
      return { id };
    }),
  };
}
