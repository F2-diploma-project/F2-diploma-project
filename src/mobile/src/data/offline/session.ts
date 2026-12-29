/**
 * Вхід і вихід для роботи без інтернету (PRD 8, FR-8.4, FR-8.20–8.22). Заклад і часовий пояс останнього профілю
 * памʼятаються, тож запуск без звʼязку одразу знає, чию копію даних показувати. Вихід стирає копію даних
 * (але не чергу видач — вийти з непорожньою чергою не дає екран профілю).
 */
import type { KeyValueStorage } from '../api/storage';
import type { AuthService, StaffSession } from '../auth';
import type { ProfileService } from '../profile';
import type { ConnectionStore } from './connection';
import { parseOr, scopeKey, withOffline, type SnapshotStore } from './snapshot';

interface Remembered {
  venueId: string;
  timezone: string;
}

const scopeRecord = (login: string) => `f2.offline.scope.${scopeKey(login, '')}`;

export function withOfflineSession(
  auth: AuthService,
  profile: ProfileService,
  deps: { snapshots: SnapshotStore; connection: ConnectionStore; secure: KeyValueStorage },
): { auth: AuthService; profile: ProfileService } {
  const { snapshots, secure } = deps;
  const restore = auth.restore?.bind(auth);
  const switchVenue = auth.switchVenue?.bind(auth);

  const withScope: ProfileService = {
    ...profile,
    async me(login) {
      const me = await profile.me(login);
      snapshots.setScope({ login: me.staff.login, venueId: me.venue.id, timezone: me.venue.timezone });
      await secure.setItem(scopeRecord(me.staff.login), JSON.stringify({ venueId: me.venue.id, timezone: me.venue.timezone } satisfies Remembered));
      return me;
    },
  };

  const profileWithCopy = withOffline(withScope, { me: () => 'profile.me', today: () => 'profile.today' }, deps);
  /** Заклад відомий лише з профілю: читаємо його одразу, щоб перші ж списки вже лягли в копію. */
  const learnVenue = async (session: StaffSession) => {
    if (session.role === 'operator' || (session.owner !== undefined && session.owner.venueId === null)) {
      snapshots.setScope(null);
      return;
    }
    try {
      await profileWithCopy.me(session.login);
    } catch {
      // Без звʼязку чи помилка профілю — вхід від цього не залежить.
    }
  };

  return {
    profile: profileWithCopy,
    auth: {
      ...auth,
      async login(login, password) {
        // Нова людина не успадковує копію й чергу попередньої, навіть якщо профіль не прочитається.
        snapshots.setScope(null);
        const session = await auth.login(login, password);
        await learnVenue(session);
        return session;
      },
      ...(switchVenue
        ? {
            async switchVenue(login: string, venue: { id: string; name: string } | null) {
              const previous = snapshots.scope();
              snapshots.setScope(null);
              let session: StaffSession;
              try {
                session = await switchVenue(login, venue);
              } catch (error) {
                // Перехід не вдався — лишаємося в поточній точці з її копією й чергою.
                snapshots.setScope(previous);
                throw error;
              }
              await learnVenue(session);
              return session;
            },
          }
        : {}),
      ...(restore
        ? {
            async restore() {
              const session = await restore();
              if (session !== null && session.role !== 'operator') {
                const raw = await secure.getItem(scopeRecord(session.login));
                const saved = parseOr<Remembered | null>(raw, null);
                // Власник у точці: памʼять про іншу точку не підставляємо.
                const venueMatches = session.owner === undefined || session.owner.venueId === saved?.venueId;
                if (saved !== null && venueMatches) snapshots.setScope({ login: session.login, ...saved });
              }
              return session;
            },
          }
        : {}),
      ...(auth.onSessionExpired
        ? {
            onSessionExpired: (listener: () => void) =>
              auth.onSessionExpired!(() => {
                // Сесія спливла: копія й черга нічиї до нового входу (черга лишається на телефоні).
                snapshots.setScope(null);
                listener();
              }),
          }
        : {}),
      async logout() {
        const scope = snapshots.scope();
        await snapshots.clearScope();
        snapshots.setScope(null);
        if (scope !== null) await secure.deleteItem(scopeRecord(scope.login));
        await auth.logout?.();
      },
    },
  };
}
