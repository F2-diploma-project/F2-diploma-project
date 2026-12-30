import * as Location from 'expo-location';
import { createApiClient, roleFromToken } from '../api/client';
import { createApiPlatformService } from '../api/platform';
import { placeFromPoint, pointFromAddress } from '../geocode';
import { createMockPlatformService } from '../mockPlatform';
import {
  PlatformError,
  createdLabel,
  lotsLine,
  timezoneLabel,
  validateKeyName,
  validatePlace,
  venueCounts,
} from '../platform';
import { createFakeApi, json, tokenPair } from '../__fixtures__/fakeApi';

jest.mock('expo-location', () => ({ reverseGeocodeAsync: jest.fn(), geocodeAsync: jest.fn() }));

const BASE = 'http://api.test';
const VENUE = {
  id: 'v1',
  name: 'Пекарня «Жито»',
  address: 'вул. Хрещатик, 1, Київ',
  latitude: 50.45,
  longitude: 30.52,
  timezone: 'Europe/Kyiv',
  status: 'active',
  active_staff_count: 2,
  active_lot_count: 1,
  version: 1,
  photo_url: '/v1/platform/venues/v1/photo?v=abc',
  created_at: '2026-12-15T09:00:00.000Z',
};
const DETAIL = { ...VENUE, admins: [] };
const KEY = { id: 'k1', name: 'Робочий сервер', created_at: '2026-12-15T09:00:00.000Z', revoked_at: null };

async function setup(routes: Parameters<typeof createFakeApi>[0]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], ...routes });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  await client.login('operator.ira', 'correct-horse-battery');
  return { ...fake, client, platform: createApiPlatformService(client) };
}

describe('оператор через бекенд', () => {
  it('заклади, картка, створення, зміна, призупинення — ті самі шляхи й тіла, що в API', async () => {
    const t = await setup({
      'GET /v1/platform/venues': [json(200, { items: [VENUE] })],
      'GET /v1/platform/venues/v1': [json(200, DETAIL)],
      'POST /v1/platform/venues': [json(201, DETAIL)],
      'PATCH /v1/platform/venues/v1': [json(200, { ...DETAIL, version: 2 })],
      'POST /v1/platform/venues/v1/suspend': [json(200, { ...DETAIL, status: 'suspended' })],
      'POST /v1/platform/venues/v1/resume': [json(200, DETAIL)],
    });
    expect(await t.platform.listVenues()).toEqual([VENUE]);
    expect(await t.platform.getVenue('v1')).toEqual(DETAIL);
    const admin = { display_name: 'Тарас', login: 'admin.taras', password: 'correct-horse-battery' };
    await t.platform.createVenue({ name: 'Жито', address: 'Київ', latitude: 1, longitude: 2, admin });
    expect(t.calls.at(-1)?.body).toEqual({ name: 'Жито', address: 'Київ', latitude: 1, longitude: 2, admin });
    expect((await t.platform.updateVenue('v1', 1, { name: 'Колосок' })).version).toBe(2);
    expect(t.calls.at(-1)?.body).toEqual({ version: 1, name: 'Колосок' });
    expect((await t.platform.setSuspended('v1', true)).status).toBe('suspended');
    expect((await t.platform.setSuspended('v1', false)).status).toBe('active');
  });

  it('адміністратори й ключі', async () => {
    const t = await setup({
      'POST /v1/platform/venues/v1/admins': [json(201, { id: 'a1', login: 'admin.b', display_name: 'Б', role: 'admin', is_active: true, created_at: VENUE.created_at })],
      'POST /v1/platform/venues/v1/admins/a1/password': [json(204)],
      'PATCH /v1/platform/venues/v1/admins/a1': [
        json(200, { id: 'a1', login: 'admin.b', display_name: 'Б', role: 'admin', is_active: false, created_at: VENUE.created_at }),
        json(409, { code: 'LAST_ACTIVE_ADMIN', message: 'x' }),
      ],
      'GET /v1/platform/api-keys': [json(200, { items: [KEY] })],
      'POST /v1/platform/api-keys': [json(201, { ...KEY, key: 'b2c_secret' })],
      'POST /v1/platform/api-keys/k1/revoke': [json(200, { ...KEY, revoked_at: VENUE.created_at })],
    });
    expect((await t.platform.addAdmin('v1', { display_name: 'Б', login: 'admin.b', password: 'correct-horse-battery' })).id).toBe('a1');
    await expect(t.platform.resetAdminPassword('v1', 'a1', 'new-secret-pass-1')).resolves.toBeUndefined();
    expect(t.calls.at(-1)?.body).toEqual({ password: 'new-secret-pass-1' });
    expect((await t.platform.setAdminActive('v1', 'a1', false)).is_active).toBe(false);
    expect(t.calls.at(-1)).toMatchObject({ method: 'PATCH', body: { is_active: false } });
    await expect(t.platform.setAdminActive('v1', 'a1', false)).rejects.toEqual(new PlatformError('LAST_ACTIVE_ADMIN'));
    expect(await t.platform.listApiKeys()).toEqual([KEY]);
    expect((await t.platform.createApiKey('Робочий сервер')).key).toBe('b2c_secret');
    expect((await t.platform.revokeApiKey('k1')).revoked_at).not.toBeNull();
  });

  it('фото: файл формою на PUT, показ — з ключем доступу', async () => {
    const t = await setup({ 'PUT /v1/platform/venues/v1/photo': [json(200, DETAIL)] });
    await t.platform.setVenuePhoto('v1', { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' });
    expect(t.calls.at(-1)).toMatchObject({ method: 'PUT', url: `${BASE}/v1/platform/venues/v1/photo` });
    expect(await t.platform.photoSource(VENUE)).toEqual({ uri: `${BASE}${VENUE.photo_url}`, headers: { Authorization: 'Bearer access-1' } });
    expect(await t.platform.photoSource({ photo_url: null })).toBeNull();
  });

  it.each([
    ['LOGIN_TAKEN', json(409, { code: 'LOGIN_TAKEN', message: 'x' }), 'LOGIN_TAKEN'],
    ['VERSION_CONFLICT', json(409, { code: 'VERSION_CONFLICT', message: 'x' }), 'VERSION_CONFLICT'],
    ['400 → VALIDATION', json(400, { code: 'VALIDATION_ERROR', message: 'x' }), 'VALIDATION'],
    ['403 → FORBIDDEN', json(403, { code: 'FORBIDDEN', message: 'x' }), 'FORBIDDEN'],
    ['404 → NOT_FOUND', json(404, { code: 'NOT_FOUND', message: 'x' }), 'NOT_FOUND'],
    ['500 → NETWORK', json(500, { code: 'INTERNAL_ERROR', message: 'x' }), 'NETWORK'],
    ['немає звʼязку → NETWORK', 'offline' as const, 'NETWORK'],
  ])('помилка: %s', async (_name, reply, code) => {
    const t = await setup({ 'GET /v1/platform/venues/v1': [reply] });
    await expect(t.platform.getVenue('v1')).rejects.toEqual(new PlatformError(code as never));
  });

  it('фото не показується, коли ключ доступу не вдалося оновити', async () => {
    const t = await setup({ 'POST /v1/auth/refresh': [json(401, { code: 'UNAUTHORIZED', message: 'x' })] });
    await t.client.clear();
    expect(await t.platform.photoSource(VENUE)).toBeNull();
  });
});

describe('роль із ключа доступу', () => {
  const token = (claims: unknown) => `h.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.s`;
  it('читає роль; без тіла, з поламаним тілом чи без ролі — null', () => {
    expect(roleFromToken(token({ role: 'operator' }))).toBe('operator');
    expect(roleFromToken('no-dots')).toBeNull();
    expect(roleFromToken('h.%%%.s')).toBeNull();
    expect(roleFromToken(token({ sub: 'x' }))).toBeNull();
  });
});

describe('адреса за точкою й точка за адресою', () => {
  const reverse = jest.mocked(Location.reverseGeocodeAsync);
  const forward = jest.mocked(Location.geocodeAsync);

  it('вулиця, номер і місто; часовий пояс, якщо геокодер його знає', async () => {
    reverse.mockResolvedValueOnce([{ street: 'вул. Хрещатик', streetNumber: '22', city: 'Київ', timezone: 'Europe/Kyiv' } as never]);
    expect(await placeFromPoint(50.45, 30.52)).toEqual({ address: 'вул. Хрещатик, 22, Київ', timezone: 'Europe/Kyiv' });
  });

  it('без вулиці — назва місця й район; нічого не знайдено чи збій — null', async () => {
    reverse.mockResolvedValueOnce([{ name: 'Площа', subregion: 'Бровари' } as never]);
    expect(await placeFromPoint(1, 2)).toEqual({ address: 'Площа, Бровари', timezone: null });
    reverse.mockResolvedValueOnce([{} as never]);
    expect(await placeFromPoint(1, 2)).toBeNull();
    reverse.mockResolvedValueOnce([]);
    expect(await placeFromPoint(1, 2)).toBeNull();
    reverse.mockRejectedValueOnce(new Error('offline'));
    expect(await placeFromPoint(1, 2)).toBeNull();
  });

  it('точка за адресою; не знайдено чи збій — null', async () => {
    forward.mockResolvedValueOnce([{ latitude: 50.4, longitude: 30.5 } as never]);
    expect(await pointFromAddress('Київ')).toEqual({ latitude: 50.4, longitude: 30.5 });
    forward.mockResolvedValueOnce([]);
    expect(await pointFromAddress('Нікуди')).toBeNull();
    forward.mockRejectedValueOnce(new Error('offline'));
    expect(await pointFromAddress('Київ')).toBeNull();
  });
});

describe('правила й підписи оператора', () => {
  it('форма закладу: назва, адреса, точка', () => {
    expect(validatePlace({ name: ' ', address: '', latitude: null, longitude: null })).toEqual({ name: 'Вкажіть назву', address: 'Вкажіть адресу', point: 'Позначте заклад на мапі' });
    expect(validatePlace({ name: 'x'.repeat(201), address: 'y'.repeat(301), latitude: 1, longitude: 2 })).toEqual({
      name: 'Не довше 200 символів',
      address: 'Не довше 300 символів',
      point: null,
    });
  });

  it('назва ключа', () => {
    expect(validateKeyName(' ')).toBe('Вкажіть назву');
    expect(validateKeyName('x'.repeat(101))).toBe('Не довше 100 символів');
    expect(validateKeyName('Робочий сервер')).toBeNull();
  });

  it('підписи: пояс, працівники й лоти, дата створення', () => {
    expect(timezoneLabel('Europe/Kyiv')).toBe('Київ (Europe/Kyiv)');
    expect(timezoneLabel('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(venueCounts({ active_staff_count: 1, active_lot_count: 0, status: 'active' })).toBe('1 працівник · активних лотів немає');
    expect(venueCounts({ active_staff_count: 5, active_lot_count: 21, status: 'active' })).toBe('5 працівників · 21 активний лот');
    expect(venueCounts({ active_staff_count: 2, active_lot_count: 3, status: 'suspended' })).toBe('2 працівники · лоти приховано');
    expect(lotsLine(0)).toBe('Активних лотів немає');
    expect(createdLabel('2026-12-15T09:00:00.000Z')).toBe('Створено 15 грудня 2026');
  });
});

describe('тестові дані оператора', () => {
  const make = (opts: Parameters<typeof createMockPlatformService>[0] = {}) => createMockPlatformService({ delayMs: 0, ...opts });

  it('адміністратора можна вимкнути й увімкнути, але не останнього активного', async () => {
    const p = make();
    const admins = (await p.getVenue('venue-zhyto')).admins;
    expect(admins.filter((a) => a.is_active)).toHaveLength(2);
    expect((await p.setAdminActive('venue-zhyto', admins[0].id, false)).is_active).toBe(false);
    await expect(p.setAdminActive('venue-zhyto', admins[1].id, false)).rejects.toEqual(new PlatformError('LAST_ACTIVE_ADMIN'));
    expect((await p.setAdminActive('venue-zhyto', admins[0].id, true)).is_active).toBe(true);
    expect((await p.getVenue('venue-zhyto')).admins.every((a) => a.is_active)).toBe(true);
  });

  it('конфлікт версії, невідомий заклад чи адміністратор, ліміт і відкликання ключів', async () => {
    const p = make();
    await expect(p.updateVenue('venue-zhyto', 9, { name: 'x' })).rejects.toEqual(new PlatformError('VERSION_CONFLICT'));
    await expect(p.getVenue('nope')).rejects.toEqual(new PlatformError('NOT_FOUND'));
    await expect(p.resetAdminPassword('venue-zhyto', 'nope', 'x')).rejects.toEqual(new PlatformError('NOT_FOUND'));
    await expect(p.setAdminActive('venue-zhyto', 'nope', false)).rejects.toEqual(new PlatformError('NOT_FOUND'));
    await expect(p.addAdmin('venue-zhyto', { display_name: 'М', login: 'ADMIN.MARIA', password: 'x' })).rejects.toEqual(new PlatformError('LOGIN_TAKEN'));
    expect((await p.addAdmin('venue-zhyto', { display_name: 'Н', login: 'admin.new', password: 'x' })).role).toBe('admin');
    await p.createApiKey('Другий');
    await expect(p.createApiKey('Третій')).rejects.toEqual(new PlatformError('API_KEY_LIMIT_REACHED'));
    await expect(p.revokeApiKey('nope')).rejects.toEqual(new PlatformError('NOT_FOUND'));
    const again = await p.revokeApiKey('key-test');
    expect(again.revoked_at).toBe('2026-12-15T09:00:00.000Z');
  });

  it('фото, призупинення й показ фото; збій звʼязку', async () => {
    const p = make();
    expect((await p.setVenuePhoto('venue-zerno', { uri: 'file:///a.jpg', mimeType: 'image/jpeg' })).photo_url).toBe('file:///a.jpg');
    expect(await p.photoSource({ photo_url: 'file:///a.jpg' })).toEqual({ uri: 'file:///a.jpg' });
    expect(await p.photoSource({ photo_url: 'mock:nope' })).toBeNull();
    expect(await p.photoSource({ photo_url: null })).toBeNull();
    expect((await p.setSuspended('venue-zhyto', true)).active_lot_count).toBe(0);
    await expect(make({ fail: true }).listVenues()).rejects.toEqual(new PlatformError('NETWORK'));
    expect(await make({ empty: true }).listVenues()).toEqual([]);
  });
});
