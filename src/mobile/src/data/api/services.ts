/** Сервіси входу й профілю поверх клієнта API — ті самі інтерфейси, що й у заглушок. */
import { AuthError, type AuthService, type StaffRole, type StaffSession } from '../auth';
import type { Me, ProfileService, TodaySummary } from '../profile';
import { ApiRequestError, type ApiClient } from './client';
import type { KeyValueStorage } from './storage';

/** Хто увійшов (роль і логін) — щоб після перезапуску одразу показати потрібні вкладки. */
const SESSION_KEY = 'f2.session';

interface MeResponse {
  staff: { id: string; login: string; display_name: string; role: StaffRole };
  venue: { name: string; photo_url: string | null };
}

function toAuthError(e: unknown): AuthError {
  if (e instanceof ApiRequestError) {
    if (e.code === 'INVALID_CREDENTIALS') return new AuthError('INVALID_CREDENTIALS');
    if (e.code === 'ACCOUNT_LOCKED') {
      const until = e.details?.locked_until;
      return new AuthError('ACCOUNT_LOCKED', typeof until === 'string' ? until : undefined);
    }
    if (e.status === 429) return new AuthError('TOO_MANY_REQUESTS');
  }
  return new AuthError('NETWORK');
}

function parseSession(raw: string | null): StaffSession | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const { role, login } = v as Record<string, unknown>;
    if ((role === 'admin' || role === 'cashier' || role === 'operator') && typeof login === 'string') return { role, login };
  } catch {
    // Пошкоджений запис — як гість.
  }
  return null;
}

export function createApiAuthService(client: ApiClient, storage: KeyValueStorage): AuthService {
  client.onSessionExpired(() => {
    void storage.deleteItem(SESSION_KEY);
  });

  const logout = async () => {
    // Відкликає вхід на сервері; без зв'язку ключі однаково стираються з телефона.
    await client.logout();
    await storage.deleteItem(SESSION_KEY);
  };

  return {
    async login(login, password) {
      try {
        await client.login(login, password);
        // Оператор платформи не має закладу, тож `/v1/venue/me` для нього закритий.
        const session: StaffSession =
          (await client.role()) === 'operator'
            ? { role: 'operator', login: login.trim() }
            : await client.get<MeResponse>('/v1/venue/me').then((me) => ({ role: me.staff.role, login: me.staff.login }));
        await storage.setItem(SESSION_KEY, JSON.stringify(session));
        return session;
      } catch (e) {
        await logout();
        throw toAuthError(e);
      }
    },

    async restore() {
      const session = parseSession(await storage.getItem(SESSION_KEY));
      if (session && (await client.hasSession())) return session;
      await logout();
      return null;
    },

    logout,

    onSessionExpired: (listener) => client.onSessionExpired(listener),
  };
}

export function createApiProfileService(client: ApiClient): ProfileService {
  return {
    async me(): Promise<Me> {
      const me = await client.get<MeResponse>('/v1/venue/me');
      return { staff: me.staff, venue: { name: me.venue.name, photo: me.venue.photo_url } };
    },
    today: () => client.get<TodaySummary>('/v1/venue/me/today'),
  };
}
