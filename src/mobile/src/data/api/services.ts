/** Сервіси входу й профілю поверх клієнта API — ті самі інтерфейси, що й у заглушок. */
import { AuthError, ownerSession, type AuthService, type StaffRole, type StaffSession } from '../auth';
import type { Me, ProfileService, TodaySummary } from '../profile';
import { ApiRequestError, type ApiClient } from './client';
import type { KeyValueStorage } from './storage';

/** Хто увійшов (роль і логін) — щоб після перезапуску одразу показати потрібні вкладки. */
const SESSION_KEY = 'f2.session';

interface MeResponse {
  staff: { id: string; login: string; display_name: string; role: StaffRole | 'owner' };
  venue: { id: string; name: string; photo_url: string | null; timezone: string };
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
    const { role, login, owner } = v as Record<string, unknown>;
    if (typeof login !== 'string') return null;
    if (typeof owner === 'object' && owner !== null) {
      const { venueId, venueName } = owner as Record<string, unknown>;
      if (role === 'owner' && venueId === null) return ownerSession(login, null);
      if (role === 'admin' && typeof venueId === 'string' && typeof venueName === 'string') return ownerSession(login, { id: venueId, name: venueName });
      return null;
    }
    if (role === 'admin' || role === 'cashier' || role === 'operator') return { role, login };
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
    // Відкликає вхід на сервері; без звʼязку ключі однаково стираються з телефона.
    await client.logout();
    await storage.deleteItem(SESSION_KEY);
  };

  return {
    async login(login, password) {
      try {
        await client.login(login, password);
        // Оператор платформи не має закладу, тож `/v1/venue/me` для нього закритий.
        const role = await client.role();
        // Оператор платформи й власник мережі («Усі точки») не мають закладу, тож `/v1/venue/me` для них закритий.
        const session: StaffSession =
          role === 'operator'
            ? { role: 'operator', login: login.trim() }
            : role === 'owner'
              ? ownerSession(login.trim(), null)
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
      if (!session || !(await client.hasSession())) {
        await logout();
        return null;
      }
      if (!session.owner?.venueId) return session;
      // Точку могли вивести з мережі: після оновлення ключів сервер повертає власника в «Усі точки».
      try {
        if ((await client.actingVenue()) === session.owner.venueId) return session;
      } catch {
        return session;
      }
      const all = ownerSession(session.login, null);
      await storage.setItem(SESSION_KEY, JSON.stringify(all));
      return all;
    },

    async switchVenue(login, venue) {
      await client.switchVenue(venue?.id ?? null);
      const session = ownerSession(login, venue);
      await storage.setItem(SESSION_KEY, JSON.stringify(session));
      return session;
    },

    logout,

    onSessionExpired: (listener) => client.onSessionExpired(listener),
  };
}

export function createApiProfileService(client: ApiClient): ProfileService {
  return {
    async me(): Promise<Me> {
      const me = await client.get<MeResponse>('/v1/venue/me');
      return { staff: me.staff, venue: { id: me.venue.id, name: me.venue.name, photo: me.venue.photo_url, timezone: me.venue.timezone } };
    },
    today: () => client.get<TodaySummary>('/v1/venue/me/today'),
  };
}
