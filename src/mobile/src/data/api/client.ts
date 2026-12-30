/**
 * Клієнт B2B API (`docs/api/openapi.yaml`): вхід, тихе оновлення пари токенів, запити з ключем.
 * Довгий (refresh) ключ — у захищеному сховищі, короткий (access, 15 хв) — лише в памʼяті.
 */
import type { KeyValueStorage } from './storage';

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export const REFRESH_TOKEN_KEY = 'f2.refresh_token';
/** Оновлюємо короткий ключ заздалегідь, щоб він не сплив дорогою до сервера. */
const EXPIRY_MARGIN_MS = 30_000;
/** Вихід не чекає сервера довше за це: людина натиснула «Вийти» — вона має вийти одразу. */
export const LOGOUT_TIMEOUT_MS = 5_000;

/** `NETWORK` — немає звʼязку чи відповіді; `SESSION_EXPIRED` — потрібно увійти знову; решта — `code` з тіла `Error`. */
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
  /** GET, що повертає текст (напр. файл CSV), а не JSON. */
  getText(path: string): Promise<string>;
  /** Запит із ключем (POST, PATCH, PUT, DELETE) — з тим самим тихим оновленням, що й `get`. */
  request<T>(method: Method, path: string, body?: unknown): Promise<T>;
  /** Чи є збережений вхід (без звернення до сервера). */
  hasSession(): Promise<boolean>;
  /** Стирає ключі з телефона. */
  clear(): Promise<void>;
  /** Відкликає вхід на сервері (не довше `LOGOUT_TIMEOUT_MS`) і стирає ключі з телефона — навіть без звʼязку. */
  logout(): Promise<void>;
  onSessionExpired(listener: () => void): () => void;
  /** Стан звʼязку з сервером після кожного запиту (PRD 8): мережева помилка — `offline`, відповідь — `online`. */
  onNetworkState(listener: (state: 'online' | 'offline') => void): () => void;
  /** Роль із чинного короткого ключа (лише щоб обрати екрани; права перевіряє сервер). */
  role(): Promise<string | null>;
  /** Точка власника мережі з чинного короткого ключа (`venue_id`); null — «Усі точки» чи не власник. */
  actingVenue(): Promise<string | null>;
  /** Власник мережі: нова пара ключів для точки чи «Усіх точок» (`POST /v1/auth/switch-venue`). */
  switchVenue(venueId: string | null): Promise<void>;
  /** Повна адреса й заголовок із ключем — щоб показати файл (напр. фото закладу) у `<Image>`. */
  authorized(path: string): Promise<{ uri: string; headers: Record<string, string> }>;
}

/** Тіло JWT (без перевірки підпису — це робить сервер). */
function claimsOf(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = globalThis.atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const claims: unknown = JSON.parse(json);
    return isRecord(claims) ? claims : null;
  } catch {
    return null;
  }
}

/** Поле `role` з тіла JWT (без перевірки підпису — це робить сервер). */
export function roleFromToken(token: string): string | null {
  const role = claimsOf(token)?.role;
  return typeof role === 'string' ? role : null;
}

/** Поле `venue_id` з тіла JWT; null — немає. */
export function venueFromToken(token: string): string | null {
  const venue = claimsOf(token)?.venue_id;
  return typeof venue === 'string' ? venue : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function isTokenPair(v: unknown): v is TokenPair {
  return isRecord(v) && typeof v.access_token === 'string' && typeof v.refresh_token === 'string' && typeof v.expires_in === 'number';
}

export function createApiClient({ baseUrl, storage, fetchFn = (input, init) => fetch(input, init), now = Date.now, timeoutMs = 15_000 }: ApiClientOptions): ApiClient {
  let access: { token: string; expiresAt: number } | null = null;
  let refreshing: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const networkListeners = new Set<(state: 'online' | 'offline') => void>();
  const network = (state: 'online' | 'offline') => networkListeners.forEach((l) => l(state));

  async function send(method: Method, path: string, body?: unknown, accessToken?: string, timeout = timeoutMs, asText = false): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const headers: Record<string, string> = { Accept: asText ? 'text/csv, application/json' : 'application/json' };
    // Файл (multipart): тип із межею формує сам fetch — JSON-заголовок його зламав би.
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body), signal: controller.signal });
    } catch {
      network('offline');
      throw new ApiRequestError('NETWORK', null);
    } finally {
      clearTimeout(timer);
    }
    network('online');
    if (asText && response.ok) return response.text();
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

  async function request<T>(method: Method, path: string, body?: unknown, asText = false): Promise<T> {
    try {
      return (await send(method, path, body, await validAccessToken(), timeoutMs, asText)) as T;
    } catch (e) {
      if (!(e instanceof ApiRequestError) || e.code !== 'UNAUTHORIZED') throw e;
    }
    // Короткий ключ відхилено (напр. годинник телефона спішить) — одна спроба з новим.
    access = null;
    try {
      return (await send(method, path, body, await validAccessToken(), timeoutMs, asText)) as T;
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'UNAUTHORIZED') return expire();
      throw e;
    }
  }

  return {
    async login(login, password) {
      await accept(await send('POST', '/v1/auth/login', { login, password }));
    },

    get<T>(path: string): Promise<T> {
      return request<T>('GET', path);
    },

    getText(path: string): Promise<string> {
      return request<string>('GET', path, undefined, true);
    },

    request: (method, path, body) => request(method, path, body),

    async hasSession() {
      return (await storage.getItem(REFRESH_TOKEN_KEY)) !== null;
    },

    clear,

    async logout() {
      // Тихе оновлення ще йде — дочекатися, щоб відкликати вже новий ключ.
      await refreshing?.catch(() => undefined);
      const refreshToken = await storage.getItem(REFRESH_TOKEN_KEY);
      // Спершу стерти з телефона: навіть якщо застосунок закриють посеред запиту, входу на телефоні вже немає.
      await clear();
      if (!refreshToken) return;
      try {
        await send('POST', '/v1/auth/logout', { refresh_token: refreshToken }, undefined, Math.min(timeoutMs, LOGOUT_TIMEOUT_MS));
      } catch {
        // Немає звʼязку чи збій сервера: ключ на телефоні вже стерто, а на сервері він сам сплине.
      }
    },

    async role() {
      return roleFromToken(await validAccessToken());
    },

    async actingVenue() {
      return venueFromToken(await validAccessToken());
    },

    async switchVenue(venueId) {
      // Як і тихе оновлення: дочекатися його, щоб передати вже новий довгий ключ. Короткий ключ сплив — спершу оновити,
      // бо оновлення змінює й довгий ключ, а сервер старий довгий ключ уже не прийме.
      await refreshing?.catch(() => undefined);
      await validAccessToken();
      const refreshToken = await storage.getItem(REFRESH_TOKEN_KEY);
      if (!refreshToken) return expire();
      await accept(await request('POST', '/v1/auth/switch-venue', { refresh_token: refreshToken, venue_id: venueId }));
    },

    async authorized(path) {
      return { uri: `${baseUrl}${path}`, headers: { Authorization: `Bearer ${await validAccessToken()}` } };
    },

    onNetworkState(listener) {
      networkListeners.add(listener);
      return () => {
        networkListeners.delete(listener);
      };
    },

    onSessionExpired(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
