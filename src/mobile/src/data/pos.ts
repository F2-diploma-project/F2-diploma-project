/**
 * Каса Poster — `GET/PUT/DELETE /v1/venue/pos-connection`, `GET/POST /v1/venue/pos-connection/imports` (`docs/api/openapi.yaml`).
 * Ключ інтеграції застосунок лише надсилає: сервер його ніколи не повертає, і застосунок його ніде не показує й не зберігає.
 */

/** Підключення каси (`PosConnection`). */
export interface PosConnection {
  provider: 'poster';
  account: string;
  /** `error` — Poster відхилив збережений ключ; касу треба підключити знову. */
  status: 'connected' | 'error';
  import_time: string | null;
  pickup_from: string | null;
  pickup_to: string | null;
  publish_immediately: boolean;
  last_error_code: PosRunErrorCode | null;
  last_error_at: string | null;
  last_success_at: string | null;
  last_failed_run_id: string | null;
  last_warning_run_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export type PosRunErrorCode = 'token_rejected' | 'pos_unavailable' | 'internal_error';
export type PosRunWarningCode = 'discrepancy' | 'floor_above_menu' | 'pickup_window_passed';

/** Запуск імпорту з журналу (`PosImportRun`). */
export interface PosImportRun {
  id: string;
  kind: 'menu' | 'stock' | 'webhook';
  trigger: 'connect' | 'schedule' | 'manual' | 'webhook';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped';
  created: number;
  updated: number;
  skipped: number;
  /** Скільки лотів отримали ціну, підняту до порога собівартості (PRD 4.12). */
  floor_applied: number;
  error_code: PosRunErrorCode | null;
  warning_code: PosRunWarningCode | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface PosConnectInput {
  account: string;
  token: string;
}

export type PosSettingsInput = Partial<Pick<PosConnection, 'import_time' | 'pickup_from' | 'pickup_to' | 'publish_immediately'>>;

/**
 * `TOKEN_REJECTED` — Poster не прийняв ключ; `UNAVAILABLE` — Poster чи черга недоступні (503); `ACCOUNT_TAKEN` — акаунт
 * уже підключено до іншого закладу; `ACCOUNT_MISMATCH` — ключ належить іншому акаунту Poster, ніж введений; `FORBIDDEN` — не адміністратор; `VALIDATION` — сервер не прийняв дані; `NETWORK` — немає зв'язку.
 */
export type PosErrorCode = 'TOKEN_REJECTED' | 'UNAVAILABLE' | 'ACCOUNT_TAKEN' | 'ACCOUNT_MISMATCH' | 'NETWORK' | 'FORBIDDEN' | 'VALIDATION';

export class PosError extends Error {
  constructor(public readonly code: PosErrorCode) {
    super(code);
  }
}

export interface PosService {
  /** Підключення закладу; `null` — каса не підключена. */
  get(): Promise<PosConnection | null>;
  connect(input: PosConnectInput): Promise<PosConnection>;
  updateSettings(patch: PosSettingsInput): Promise<PosConnection>;
  disconnect(): Promise<void>;
  /** До 20 найновіших запусків, новіші зверху. */
  listImports(): Promise<PosImportRun[]>;
  importNow(): Promise<{ id: string }>;
}

/** Акаунт Poster — частина адреси до `.joinposter.com`: малі латинські літери, цифри, дефіс (як перевіряє сервер). */
const ACCOUNT_RE = /^[a-z0-9-]{1,63}$/;

/**
 * Назва акаунта з того, що ввів адміністратор: сама назва або вся адреса (`https://cafe.joinposter.com/`).
 * Як на сервері: без пробілів по краях, малими літерами, без `https://` / `http://`, кінцевих `/` і `.joinposter.com`.
 */
export function normalizePosterAccount(account: string): string {
  return account
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .replace(/\.joinposter\.com$/, '');
}

export function validatePosConnect({ account, token }: PosConnectInput): { account: string | null; token: string | null } {
  const a = normalizePosterAccount(account);
  const k = token.trim();
  return {
    account: !a ? 'Вкажіть акаунт Poster' : !ACCOUNT_RE.test(a) ? 'Лише малі латинські літери, цифри й дефіс' : null,
    token: !k ? 'Вставте ключ інтеграції' : /\s/.test(k) || k.length > 200 ? 'Ключ без пробілів, до 200 символів' : null,
  };
}

/** Короткий стан каси для екранів «Меню», «Позиція меню» й «Налаштування». */
export interface PosStatus {
  connected: boolean;
  provider: 'Poster' | null;
  /** Час щоденного імпорту, «21:00». */
  import_time: string | null;
}

/** Стан каси для інших екранів: збій чи відсутність доступу не мають ламати меню — тоді «не підключено». */
export async function posStatus(service: Pick<PosService, 'get'>): Promise<PosStatus> {
  try {
    const conn = await service.get();
    if (conn) return { connected: true, provider: 'Poster', import_time: conn.import_time };
  } catch {
    // див. опис
  }
  return { connected: false, provider: null, import_time: null };
}
