/**
 * Фіскальні чеки через програмний РРО Checkbox — `GET/PUT/DELETE /v1/venue/fiscal-connection` (`docs/api/openapi.yaml`).
 * Ключ ліцензії й PIN-код касира застосунок лише надсилає: сервер їх не повертає, застосунок ніде не зберігає й не показує.
 */

/** Стан каси закладу (`FiscalConnection`). */
export interface FiscalConnection {
  connected: boolean;
  provider: 'checkbox' | 'fake' | null;
  /** Перемикач «Видавати чеки». */
  enabled: boolean;
  /** `error` — Checkbox відхилив збережені ключі; касу треба підключити знову. */
  status: 'connected' | 'error' | null;
  last_error_code: 'credentials_rejected' | 'key_mismatch' | 'provider_rejected' | 'internal_error' | null;
  connected_at: string | null;
}

export interface FiscalConnectInput {
  license_key: string;
  pin_code: string;
}

/**
 * `CREDENTIALS_REJECTED` — Checkbox не прийняв ключ чи PIN-код; `UNAVAILABLE` — Checkbox недоступний (503);
 * `MODULE_OFF` — модуль чеків вимкнено на сервері (404); `RATE_LIMITED` — забагато спроб; `VALIDATION` — сервер не прийняв
 * дані; `FORBIDDEN` — не адміністратор; `NETWORK` — немає зв'язку.
 */
export type FiscalErrorCode = 'CREDENTIALS_REJECTED' | 'UNAVAILABLE' | 'MODULE_OFF' | 'RATE_LIMITED' | 'VALIDATION' | 'FORBIDDEN' | 'NETWORK';

export class FiscalError extends Error {
  constructor(public readonly code: FiscalErrorCode) {
    super(code);
  }
}

export interface FiscalService {
  get(): Promise<FiscalConnection>;
  connect(input: FiscalConnectInput): Promise<FiscalConnection>;
  setEnabled(enabled: boolean): Promise<FiscalConnection>;
  disconnect(): Promise<void>;
}

/** Як перевіряє сервер: ключ 8–128 символів без пробілів, PIN-код — 4–16 цифр (пробіли по краях не рахуються). */
export function validFiscalConnect({ license_key, pin_code }: FiscalConnectInput): boolean {
  const key = license_key.trim();
  return key.length >= 8 && key.length <= 128 && !/\s/.test(key) && /^[0-9]{4,16}$/.test(pin_code.trim());
}

/** Стан для рядка «Фіскальні чеки» в «Налаштуваннях»; `null` — рядок не показуємо (модуль вимкнено чи збій). */
export async function fiscalStatus(service: Pick<FiscalService, 'get'>): Promise<{ connected: boolean } | null> {
  try {
    const conn = await service.get();
    return { connected: conn.connected && conn.status === 'connected' };
  } catch {
    return null;
  }
}
