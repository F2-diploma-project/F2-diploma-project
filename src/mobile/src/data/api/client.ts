/**
 * Клієнт B2B API (`docs/api/openapi.yaml`): вхід, тихе оновлення пари токенів, запити з ключем.
 * Довгий (refresh) ключ — у захищеному сховищі, короткий (access, 15 хв) — лише в пам'яті.
 */
import type { KeyValueStorage } from './storage';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export const REFRESH_TOKEN_KEY = 'f2.refresh_token';
/** Оновлюємо короткий ключ заздалегідь, щоб він не сплив дорогою до сервера. */
const EXPIRY_MARGIN_MS = 30_000;

/** `NETWORK` — немає зв'язку чи відповіді; `SESSION_EXPIRED` — потрібно увійти знову; решта — `code` з тіла `Error`. */
export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number | null,
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface ApiClientOptions {
  baseUrl: string;
  storage: KeyValueStorage;
  fetchFn?: FetchFn;
  now?: () => number;
  timeoutMs?: number;
}

export interface ApiClient {
  login(login: string, password: string): Promise<void>;
  get<T>(path: string): Promise<T>;
  /** Чи є збережений вхід (без звернення до сервера). */
  hasSession(): Promise<boolean>;
  /** Стирає ключі з телефона. */
  clear(): Promise<void>;
  onSessionExpired(listener: () => void): () => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function isTokenPair(v: unknown): v is TokenPair {
  return isRecord(v) && typeof v.access_token === 'string' && typeof v.refresh_token === 'string' && typeof v.expires_in === 'number';
}

export function createApiClient({ baseUrl, storage, fetchFn = (input, init) => fetch(input, init), now = Date.now, timeoutMs = 15_000 }: ApiClientOptions): ApiClient {
  let access: { token: string; expiresAt: number } | null = null;
  let refreshing: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  async function send(method: 'GET' | 'POST', path: string, body?: unknown, accessToken?: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
    } catch {
      throw new ApiRequestError('NETWORK', null);
    } finally {
      clearTimeout(timer);
    }
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return data;
    const code = isRecord(data) && typeof data.code === 'string' ? data.code : `HTTP_${response.status}`;
    const details = isRecord(data) && isRecord(data.details) ? data.details : undefined;
    throw new ApiRequestError(code, response.status, details);
  }

  async function accept(pair: unknown): Promise<void> {
    if (!isTokenPair(pair)) throw new ApiRequestError('INVALID_RESPONSE', 200);
    await storage.setItem(REFRESH_TOKEN_KEY, pair.refresh_token);
    access = { token: pair.access_token, expiresAt: now() + pair.expires_in * 1000 };
  }

  async function clear(): Promise<void> {
    access = null;
    await storage.deleteItem(REFRESH_TOKEN_KEY);
  }

  async function expire(): Promise<never> {
    await clear();
    listeners.forEach((l) => l());
    throw new ApiRequestError('SESSION_EXPIRED', 401);
  }

  /** Одне оновлення на всіх: сервер відкликає весь ланцюг, якщо той самий довгий ключ прийде двічі. */
  function refresh(): Promise<void> {
    refreshing ??= (async () => {
      try {
        const refreshToken = await storage.getItem(REFRESH_TOKEN_KEY);
        if (!refreshToken) return await expire();
        try {
          await accept(await send('POST', '/v1/auth/refresh', { refresh_token: refreshToken }));
        } catch (e) {
          if (e instanceof ApiRequestError && e.status === 401) return await expire();
          throw e;
        }
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function validAccessToken(): Promise<string> {
    if (!access || access.expiresAt - EXPIRY_MARGIN_MS <= now()) await refresh();
    if (!access) return expire();
    return access.token;
  }

  return {
    async login(login, password) {
      await accept(await send('POST', '/v1/auth/login', { login, password }));
    },

    async get<T>(path: string): Promise<T> {
      try {
        return (await send('GET', path, undefined, await validAccessToken())) as T;
      } catch (e) {
        if (!(e instanceof ApiRequestError) || e.code !== 'UNAUTHORIZED') throw e;
      }
      // Короткий ключ відхилено (напр. годинник телефона спішить) — одна спроба з новим.
      access = null;
      try {
        return (await send('GET', path, undefined, await validAccessToken())) as T;
      } catch (e) {
        if (e instanceof ApiRequestError && e.code === 'UNAUTHORIZED') return expire();
        throw e;
      }
    },

    async hasSession() {
      return (await storage.getItem(REFRESH_TOKEN_KEY)) !== null;
    },

    clear,

    onSessionExpired(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
