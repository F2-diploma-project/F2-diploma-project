import AsyncStorage from '@react-native-async-storage/async-storage';
import { createMemoryStorage } from '../../api/storage';
import type { AuthService, StaffSession } from '../../auth';
import type { Me, ProfileService } from '../../profile';
import { createConnectionStore } from '../connection';
import { withOfflineSession } from '../session';
import { createSnapshotStore } from '../snapshot';

const me: Me = {
  staff: { id: 's-1', login: 'cashier.olena', role: 'cashier', display_name: 'Олена Коваль' },
  venue: { id: 'venue-1', name: 'Кавʼярня', photo: null, timezone: 'Europe/Kyiv' },
};

describe('вхід і вихід без звʼязку (PRD 8, FR-8.4, FR-8.20–8.22)', () => {
  async function setup(session: StaffSession | null = { role: 'cashier', login: 'cashier.olena' }) {
    await AsyncStorage.clear();
    const secure = createMemoryStorage();
    const connection = createConnectionStore();
    const snapshots = createSnapshotStore(AsyncStorage);
    let online = true;
    const auth: AuthService = { login: jest.fn(), restore: jest.fn(async () => session), logout: jest.fn(async () => undefined) };
    const profile: ProfileService = {
      me: jest.fn(async () => {
        if (!online) {
          connection.report('offline');
          throw new Error('NETWORK');
        }
        connection.report('online');
        return me;
      }),
      today: jest.fn(),
    };
    const wrapped = withOfflineSession(auth, profile, { snapshots, connection, secure });
    return { ...wrapped, snapshots, connection, secure, goOffline: () => (online = false) };
  }

  it('профіль задає, чия копія даних, і сам зберігається в копії', async () => {
    const t = await setup();
    await t.profile.me('cashier.olena');
    expect(t.snapshots.scope()).toEqual({ login: 'cashier.olena', venueId: 'venue-1', timezone: 'Europe/Kyiv' });
    t.goOffline();
    await expect(t.profile.me('cashier.olena')).resolves.toEqual(me);
  });

  it('запуск без звʼязку: збережений вхід відновлює, чия копія, ще до першого запиту — і профіль береться з копії', async () => {
    const first = await setup();
    await first.profile.me('cashier.olena');
    // «Перезапуск»: нова копія сховищ у памʼяті, та сама пара сховищ на диску.
    const snapshots = createSnapshotStore(AsyncStorage);
    const connection = createConnectionStore();
    const offlineProfile: ProfileService = { me: async () => (connection.report('offline'), Promise.reject(new Error('NETWORK'))), today: jest.fn() };
    const auth: AuthService = { login: jest.fn(), restore: async () => ({ role: 'cashier', login: 'cashier.olena' }) };
    const again = withOfflineSession(auth, offlineProfile, { snapshots, connection, secure: first.secure });
    await again.auth.restore?.();
    expect(snapshots.scope()).toEqual({ login: 'cashier.olena', venueId: 'venue-1', timezone: 'Europe/Kyiv' });
    await expect(again.profile.me('cashier.olena')).resolves.toEqual(me);
    expect(connection.lastSyncAt()).not.toBeNull();
  });

  it('вихід стирає копію даних і памʼять про заклад', async () => {
    const t = await setup();
    await t.profile.me('cashier.olena');
    await t.auth.logout?.();
    expect(t.snapshots.scope()).toBeNull();
    t.snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    expect(await t.snapshots.load('profile.me')).toBeNull();
    expect(Object.keys(t.secure.dump())).toEqual([]);
  });

  it('власник у точці: збережений заклад іншої точки не підставляється', async () => {
    const t = await setup();
    await t.profile.me('cashier.olena');
    const snapshots = createSnapshotStore(AsyncStorage);
    const owner: StaffSession = { role: 'admin', login: 'cashier.olena', owner: { venueId: 'venue-2', venueName: 'Інша' } };
    const again = withOfflineSession({ login: jest.fn(), restore: async () => owner }, t.profile, { snapshots, connection: t.connection, secure: t.secure });
    await again.auth.restore?.();
    expect(snapshots.scope()).toBeNull();
  });

  it('одразу після входу копія вже знає заклад — профіль читається сам', async () => {
    const t = await setup();
    const auth: AuthService = { login: async () => ({ role: 'cashier', login: 'cashier.olena' }) };
    const snapshots = createSnapshotStore(AsyncStorage);
    const profile: ProfileService = { me: async () => me, today: jest.fn() };
    const wrapped = withOfflineSession(auth, profile, { snapshots, connection: t.connection, secure: t.secure });
    await wrapped.auth.login('cashier.olena', 'pw');
    expect(snapshots.scope()).toEqual({ login: 'cashier.olena', venueId: 'venue-1', timezone: 'Europe/Kyiv' });
  });

  it('власник переходить у точку — копія перемикається на неї; «Усі точки» — без копії', async () => {
    const snapshots = createSnapshotStore(AsyncStorage);
    const venue2: Me = { ...me, venue: { ...me.venue, id: 'venue-2' } };
    const auth: AuthService = {
      login: jest.fn(),
      switchVenue: async (login, venue) => ({ role: 'admin', login, owner: { venueId: venue?.id ?? null, venueName: venue?.name } }),
    };
    const wrapped = withOfflineSession(auth, { me: async () => venue2, today: jest.fn() }, { snapshots, connection: createConnectionStore(), secure: createMemoryStorage() });
    await wrapped.auth.switchVenue?.('cashier.olena', { id: 'venue-2', name: 'Друга' });
    expect(snapshots.scope()?.venueId).toBe('venue-2');
    await wrapped.auth.switchVenue?.('cashier.olena', null);
    expect(snapshots.scope()).toBeNull();
  });
});


describe('новий вхід не успадковує копію попередньої людини (аудит безпеки)', () => {
  it('профіль після входу не прочитався — копії й черги немає, а не чужі', async () => {
    const snapshots = createSnapshotStore(AsyncStorage);
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    const auth: AuthService = { login: async () => ({ role: 'cashier', login: 'cashier.taras' }) };
    const profile: ProfileService = { me: async () => Promise.reject(new Error('INTERNAL')), today: jest.fn() };
    const wrapped = withOfflineSession(auth, profile, { snapshots, connection: createConnectionStore(), secure: createMemoryStorage() });
    await wrapped.auth.login('cashier.taras', 'pw');
    expect(snapshots.scope()).toBeNull();
  });

  it('сесія спливла — копія нічия, доки не ввійдуть знову', async () => {
    const snapshots = createSnapshotStore(AsyncStorage);
    snapshots.setScope({ login: 'cashier.olena', venueId: 'venue-1' });
    let expire: () => void = () => undefined;
    const auth: AuthService = { login: jest.fn(), onSessionExpired: (l) => ((expire = l), () => undefined) };
    const wrapped = withOfflineSession(auth, { me: jest.fn(), today: jest.fn() }, { snapshots, connection: createConnectionStore(), secure: createMemoryStorage() });
    wrapped.auth.onSessionExpired?.(() => undefined);
    expire();
    expect(snapshots.scope()).toBeNull();
  });
});

describe('невдалий перехід між точками (повторна рецензія)', () => {
  it('перехід не вдався — копія й черга лишаються за поточною точкою', async () => {
    const snapshots = createSnapshotStore(AsyncStorage);
    const scope = { login: 'cashier.olena', venueId: 'venue-1', timezone: 'Europe/Kyiv' };
    snapshots.setScope(scope);
    const auth: AuthService = { login: jest.fn(), switchVenue: async () => Promise.reject(new Error('NETWORK')) };
    const wrapped = withOfflineSession(auth, { me: jest.fn(), today: jest.fn() }, { snapshots, connection: createConnectionStore(), secure: createMemoryStorage() });
    await expect(wrapped.auth.switchVenue?.('cashier.olena', { id: 'venue-2', name: 'Друга' })).rejects.toThrow('NETWORK');
    expect(snapshots.scope()).toEqual(scope);
  });
});
