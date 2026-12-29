/** Імітація сервера для тестів: черга відповідей і журнал запитів. Справжня мережа не використовується. */
import type { FetchFn } from '../api/client';
import { createMemoryStorage } from '../api/storage';

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Reply = { status: number; body?: unknown } | 'offline' | 'hang';

export function json(status: number, body?: unknown): Reply {
  return { status, body };
}

export function tokenPair(n: number, expiresIn = 900) {
  return { access_token: `access-${n}`, refresh_token: `refresh-token-number-${n}-xxxxxxxx`, token_type: 'Bearer', expires_in: expiresIn };
}

export const ME_ADMIN = {
  staff: { id: '0b8f0a9e-1111-4000-8000-000000000001', login: 'admin.maria', display_name: 'Марія Гнатюк', role: 'admin' },
  venue: { id: '8a3f2c1d-4b5e-4f60-9a71-0c2d3e4f5a6b', name: 'Пекарня «Жито»', photo_url: null, timezone: 'Europe/Kyiv' },
};

/** Відповідає за маршрутом: `routes['POST /v1/auth/login']` — черга відповідей (остання повторюється). */
export function createFakeApi(routes: Record<string, Reply[]>) {
  const calls: Call[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, headers, body });
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const queue = routes[`${method} ${path}`];
    if (!queue || queue.length === 0) throw new Error(`Немає відповіді для ${method} ${path}`);
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    if (reply === 'offline') throw new TypeError('Network request failed');
    if (reply === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
      });
    }
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => (typeof reply.body === 'string' ? JSON.parse(reply.body) : reply.body),
      text: async () => (typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)),
    } as Response;
  };
  return { fetchFn, calls, storage: createMemoryStorage() };
}
