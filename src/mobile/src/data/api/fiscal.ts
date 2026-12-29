/** Фіскальні чеки поверх клієнта API — той самий інтерфейс, що й у заглушки (`mockFiscal.ts`). Контракт — `docs/api/openapi.yaml`. */
import { FiscalError, type FiscalConnection, type FiscalService } from '../fiscal';
import { ApiRequestError, type ApiClient } from './client';

const PATH = '/v1/venue/fiscal-connection';

function rejectedKeys(details: Record<string, unknown> | undefined): boolean {
  const fields = details?.fields;
  return Array.isArray(fields) && fields.some((f: unknown) => typeof f === 'object' && f !== null && (f as { issue?: unknown }).issue === 'credentials_rejected');
}

function toFiscalError(e: unknown): FiscalError {
  if (e instanceof ApiRequestError) {
    if (e.status === 400) return new FiscalError(rejectedKeys(e.details) ? 'CREDENTIALS_REJECTED' : 'VALIDATION');
    if (e.status === 403) return new FiscalError('FORBIDDEN');
    if (e.status === 404) return new FiscalError('MODULE_OFF');
    if (e.status === 429) return new FiscalError('RATE_LIMITED');
    if (e.status === 503) return new FiscalError('UNAVAILABLE');
  }
  return new FiscalError('NETWORK');
}

async function fiscalCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toFiscalError(e);
  }
}

export function createApiFiscalService(client: ApiClient): FiscalService {
  return {
    get: () => fiscalCall(() => client.get<FiscalConnection>(PATH)),
    connect: ({ license_key, pin_code }) =>
      fiscalCall(() => client.request<FiscalConnection>('PUT', PATH, { license_key: license_key.trim(), pin_code: pin_code.trim() })),
    setEnabled: (enabled) => fiscalCall(() => client.request<FiscalConnection>('PUT', PATH, { enabled })),
    disconnect: () =>
      fiscalCall(async () => {
        await client.request<unknown>('DELETE', PATH);
      }),
  };
}
