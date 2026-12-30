/** Оператор платформи на тестових даних: заклади й ключі в памʼяті, без сервера. Не справжні заклади й люди. */
import type { ImageSourcePropType } from 'react-native';
import {
  DEFAULT_TIMEZONE,
  MAX_ACTIVE_KEYS,
  PlatformError,
  type ApiKey,
  type CreatedApiKey,
  type PlatformService,
  type PlatformVenue,
  type PlatformVenueDetail,
} from './platform';
import type { Staff } from './staff';

const PHOTOS: Record<string, ImageSourcePropType> = {
  bakery: require('../../assets/photos/venue_bakery.jpg'),
  cafe: require('../../assets/photos/venue_cafe.jpg'),
  canteen: require('../../assets/photos/venue_canteen.jpg'),
};

const admin = (id: string, login: string, display_name: string): Staff => ({ id, login, display_name, role: 'admin', is_active: true, created_at: '2026-10-01T09:00:00.000Z' });

function seedVenues(): PlatformVenueDetail[] {
  const base = { timezone: DEFAULT_TIMEZONE, version: 1, network_id: null, created_at: '2026-10-01T09:00:00.000Z' };
  return [
    { ...base, id: 'venue-zhyto', name: 'Пекарня «Жито»', address: 'вул. Хрещатик, 1, Київ', latitude: 50.4501, longitude: 30.5234, status: 'active', active_staff_count: 3, active_lot_count: 5, photo_url: 'mock:bakery', admins: [admin('adm-maria', 'admin.maria', 'Марія Гнатюк'), admin('adm-taras', 'admin.taras', 'Тарас Бойко')] },
    { ...base, id: 'venue-zerno', name: 'Кавʼярня «Зерно»', address: 'вул. Січових Стрільців, 5, Львів', latitude: 49.8419, longitude: 24.0315, status: 'active', active_staff_count: 2, active_lot_count: 2, photo_url: null, admins: [admin('adm-ivan', 'admin.ivan', 'Іван Дорош')] },
    { ...base, id: 'venue-smak', name: 'Їдальня «Смаколик»', address: 'просп. Науки, 14, Харків', latitude: 50.0123, longitude: 36.2289, status: 'suspended', active_staff_count: 4, active_lot_count: 0, photo_url: 'mock:canteen', admins: [admin('adm-olha', 'admin.olha', 'Ольга Литвин')] },
  ];
}

export function createMockPlatformService({ delayMs = 300, fail = false, empty = false }: { delayMs?: number; fail?: boolean; empty?: boolean } = {}): PlatformService {
  let venues = empty ? [] : seedVenues();
  let keys: ApiKey[] = [
    { id: 'key-test', name: 'Тестовий сервер', created_at: '2026-12-02T09:00:00.000Z', revoked_at: '2026-12-15T09:00:00.000Z' },
    { id: 'key-main', name: 'Робочий сервер', created_at: '2026-12-15T09:00:00.000Z', revoked_at: null },
  ];
  let seq = 0;
  const wait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new PlatformError('NETWORK')) : resolve()), delayMs));
  const find = (id: string) => {
    const v = venues.find((x) => x.id === id);
    if (!v) throw new PlatformError('NOT_FOUND');
    return v;
  };
  const replace = (next: PlatformVenueDetail) => {
    venues = venues.map((v) => (v.id === next.id ? next : v));
    return { ...next };
  };
  const logins = () => venues.flatMap((v) => v.admins.map((a) => a.login.toLowerCase()));
  const summary = ({ admins: _admins, ...v }: PlatformVenueDetail): PlatformVenue => v;

  return {
    async listVenues() {
      await wait();
      return venues.map(summary);
    },
    async getVenue(id) {
      await wait();
      return { ...find(id) };
    },
    async createVenue(input) {
      await wait();
      if (logins().includes(input.admin.login.toLowerCase())) throw new PlatformError('LOGIN_TAKEN');
      seq += 1;
      const venue: PlatformVenueDetail = {
        id: `venue-new-${seq}`,
        network_id: null,
        name: input.name,
        address: input.address,
        latitude: input.latitude,
        longitude: input.longitude,
        timezone: input.timezone ?? DEFAULT_TIMEZONE,
        status: 'active',
        active_staff_count: 1,
        active_lot_count: 0,
        version: 1,
        photo_url: null,
        created_at: new Date().toISOString(),
        admins: [admin(`adm-new-${seq}`, input.admin.login, input.admin.display_name)],
      };
      venues = [venue, ...venues];
      return { ...venue };
    },
    async updateVenue(id, version, changes) {
      await wait();
      const v = find(id);
      if (v.version !== version) throw new PlatformError('VERSION_CONFLICT');
      return replace({ ...v, ...changes, version: v.version + 1 });
    },
    async setVenuePhoto(id, photo) {
      await wait();
      return replace({ ...find(id), photo_url: photo.uri });
    },
    async setSuspended(id, suspended) {
      await wait();
      const v = find(id);
      return replace({ ...v, status: suspended ? 'suspended' : 'active', active_lot_count: suspended ? 0 : v.active_lot_count });
    },
    async addAdmin(venueId, input) {
      await wait();
      const v = find(venueId);
      if (logins().includes(input.login.toLowerCase())) throw new PlatformError('LOGIN_TAKEN');
      seq += 1;
      const created = admin(`adm-new-${seq}`, input.login, input.display_name);
      replace({ ...v, admins: [...v.admins, created], active_staff_count: v.active_staff_count + 1 });
      return created;
    },
    async resetAdminPassword(venueId, adminId) {
      await wait();
      if (!find(venueId).admins.some((a) => a.id === adminId)) throw new PlatformError('NOT_FOUND');
    },
    async setAdminActive(venueId, adminId, active) {
      await wait();
      const v = find(venueId);
      const current = v.admins.find((a) => a.id === adminId);
      if (!current) throw new PlatformError('NOT_FOUND');
      // Як на сервері: заклад не лишається без активного адміністратора.
      if (!active && current.is_active && v.admins.filter((a) => a.is_active).length <= 1) throw new PlatformError('LAST_ACTIVE_ADMIN');
      const next = { ...current, is_active: active };
      const shift = active === current.is_active ? 0 : active ? 1 : -1;
      replace({ ...v, admins: v.admins.map((a) => (a.id === adminId ? next : a)), active_staff_count: v.active_staff_count + shift });
      return { ...next };
    },
    async listApiKeys() {
      await wait();
      return keys.map((k) => ({ ...k }));
    },
    async createApiKey(name) {
      await wait();
      if (keys.filter((k) => k.revoked_at === null).length >= MAX_ACTIVE_KEYS) throw new PlatformError('API_KEY_LIMIT_REACHED');
      seq += 1;
      const created: CreatedApiKey = { id: `key-new-${seq}`, name, created_at: new Date().toISOString(), revoked_at: null, key: `b2c_mock${seq}Q3h7vN0kX2pL9sRw4TzYc8mE1aJ6uB5d` };
      keys = [...keys, { id: created.id, name, created_at: created.created_at, revoked_at: null }];
      return created;
    },
    async revokeApiKey(id) {
      await wait();
      const k = keys.find((x) => x.id === id);
      if (!k) throw new PlatformError('NOT_FOUND');
      const next = { ...k, revoked_at: k.revoked_at ?? new Date().toISOString() };
      keys = keys.map((x) => (x.id === id ? next : x));
      return { ...next };
    },
    async photoSource(venue) {
      if (!venue.photo_url) return null;
      if (venue.photo_url.startsWith('mock:')) return PHOTOS[venue.photo_url.slice(5)] ?? null;
      return { uri: venue.photo_url };
    },
  };
}
