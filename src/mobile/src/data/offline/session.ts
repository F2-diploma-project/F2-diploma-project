/**
 * Вхід і вихід для роботи без інтернету (PRD 8, FR-8.4, FR-8.20–8.22). Заклад і часовий пояс останнього профілю
 * памʼятаються, тож запуск без звʼязку одразу знає, чию копію даних показувати. Вихід стирає копію даних
 * (але не чергу видач — вийти з непорожньою чергою не дає екран профілю).
 */
import type { KeyValueStorage } from '../api/storage';
import type { AuthService } from '../auth';
import type { ProfileService } from '../profile';
import type { ConnectionStore } from './connection';
import { scopeKey, withOffline, type SnapshotStore } from './snapshot';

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

  const withScope: ProfileService = {
    ...profile,
    async me(login) {
      const me = await profile.me(login);
      snapshots.setScope({ login: me.staff.login, venueId: me.venue.id, timezone: me.venue.timezone });
      await secure.setItem(scopeRecord(me.staff.login), JSON.stringify({ venueId: me.venue.id, timezone: me.venue.timezone } satisfies Remembered));
      return me;
    },
  };

  return {
    profile: withOffline(withScope, { me: () => 'profile.me' }, deps),
    auth: {
      ...auth,
      ...(restore
        ? {
            async restore() {
              const session = await restore();
              if (session !== null && session.role !== 'operator') {
                const raw = await secure.getItem(scopeRecord(session.login));
                const saved = raw === null ? null : (JSON.parse(raw) as Remembered);
                // Власник у точці: памʼять про іншу точку не підставляємо.
                const venueMatches = session.owner === undefined || session.owner.venueId === saved?.venueId;
                if (saved !== null && venueMatches) snapshots.setScope({ login: session.login, ...saved });
              }
              return session;
            },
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
