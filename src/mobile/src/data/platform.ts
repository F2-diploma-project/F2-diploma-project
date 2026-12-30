/**
 * Оператор платформи — `/v1/platform/*` (`docs/api/openapi.yaml`, схеми `PlatformVenue`, `PlatformVenueDetail`,
 * `CreatePlatformVenueRequest`, `UpdatePlatformVenueRequest`, `ApiKey`). Оператор не належить жодному закладу.
 */
import type { ImageSourcePropType } from 'react-native';
import { plural } from './format';
import { validateCashier, type CreateCashierRequest, type Staff } from './staff';

export type VenueStatus = 'active' | 'suspended';

export interface PlatformVenue {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  timezone: string;
  status: VenueStatus;
  active_staff_count: number;
  active_lot_count: number;
  version: number;
  /** Шлях до фото на сервері (з токеном оператора); null — фото немає, показуємо іконку. */
  photo_url: string | null;
  /** Мережа закладів (PRD 7); null — заклад не в мережі. */
  network_id: string | null;
  created_at: string;
}

export interface PlatformVenueDetail extends PlatformVenue {
  admins: Staff[];
}

export interface VenuePlace {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

export interface NewVenue extends VenuePlace {
  timezone?: string;
  admin: CreateCashierRequest;
}

export type VenueChanges = Partial<VenuePlace & { timezone: string }>;

export interface ApiKey {
  id: string;
  name: string;
  created_at: string;
  revoked_at: string | null;
}

/** Ключ показується лише один раз — у відповіді на створення. */
export interface CreatedApiKey extends ApiKey {
  key: string;
}

export type PlatformErrorCode =
  | 'LOGIN_TAKEN'
  | 'VERSION_CONFLICT'
  | 'API_KEY_LIMIT_REACHED'
  | 'INVALID_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'LAST_ACTIVE_ADMIN'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'NETWORK';

export class PlatformError extends Error {
  constructor(public readonly code: PlatformErrorCode) {
    super(code);
  }
}

export interface PlatformService {
  listVenues(): Promise<PlatformVenue[]>;
  getVenue(id: string): Promise<PlatformVenueDetail>;
  /** Заклад і перший адміністратор — разом або нічого. */
  createVenue(input: NewVenue): Promise<PlatformVenueDetail>;
  updateVenue(id: string, version: number, changes: VenueChanges): Promise<PlatformVenueDetail>;
  /** Фото з галереї телефона (`uri` від expo-image-picker). */
  setVenuePhoto(id: string, photo: { uri: string; mimeType: string }): Promise<PlatformVenueDetail>;
  setSuspended(id: string, suspended: boolean): Promise<PlatformVenueDetail>;
  addAdmin(venueId: string, admin: CreateCashierRequest): Promise<Staff>;
  resetAdminPassword(venueId: string, adminId: string, password: string): Promise<void>;
  /** Вимкнути (`false`) чи знову увімкнути (`true`) адміністратора; останнього активного — `LAST_ACTIVE_ADMIN`. */
  setAdminActive(venueId: string, adminId: string, active: boolean): Promise<Staff>;
  listApiKeys(): Promise<ApiKey[]>;
  createApiKey(name: string): Promise<CreatedApiKey>;
  revokeApiKey(id: string): Promise<ApiKey>;
  /** Звідки показати фото закладу (з ключем доступу); null — фото немає. */
  photoSource(venue: Pick<PlatformVenue, 'photo_url'>): Promise<ImageSourcePropType | null>;
}

export const DEFAULT_TIMEZONE = 'Europe/Kyiv';
export const NAME_MAX = 200;
export const ADDRESS_MAX = 300;
export const KEY_NAME_MAX = 100;
export const MAX_ACTIVE_KEYS = 2;

/** Часові пояси для вибору: свій текст ввести не можна (рішення Марії, 2026-12-18). Решта IANA — через пошук не потрібні. */
export const TIMEZONES: { id: string; city: string; offset: string }[] = [
  { id: 'Europe/Kyiv', city: 'Київ', offset: 'UTC+2' },
  { id: 'Europe/Chisinau', city: 'Кишинів', offset: 'UTC+2' },
  { id: 'Europe/Bucharest', city: 'Бухарест', offset: 'UTC+2' },
  { id: 'Europe/Warsaw', city: 'Варшава', offset: 'UTC+1' },
  { id: 'Europe/Berlin', city: 'Берлін', offset: 'UTC+1' },
  { id: 'Europe/London', city: 'Лондон', offset: 'UTC+0' },
];

/** «Київ (Europe/Kyiv)»; невідомий список поясу — як є. */
export function timezoneLabel(id: string): string {
  const known = TIMEZONES.find((z) => z.id === id);
  return known ? `${known.city} (${id})` : id;
}

export type PlaceErrors = Record<'name' | 'address' | 'point', string | null>;

/** Крок «1/2 Заклад» і «Змінити заклад». Точка обовʼязкова: без неї покупці не знайдуть заклад. */
export function validatePlace(p: { name: string; address: string; latitude: number | null; longitude: number | null }): PlaceErrors {
  const name = p.name.trim();
  const address = p.address.trim();
  return {
    name: !name ? 'Вкажіть назву' : name.length > NAME_MAX ? `Не довше ${NAME_MAX} символів` : null,
    address: !address ? 'Вкажіть адресу' : address.length > ADDRESS_MAX ? `Не довше ${ADDRESS_MAX} символів` : null,
    point: p.latitude === null || p.longitude === null ? 'Позначте заклад на мапі' : null,
  };
}

/** Перший адміністратор — ті самі правила, що для касира. */
export const validateAdmin = validateCashier;

export function validateKeyName(name: string): string | null {
  const n = name.trim();
  return !n ? 'Вкажіть назву' : n.length > KEY_NAME_MAX ? `Не довше ${KEY_NAME_MAX} символів` : null;
}

/** «5 активних лотів», «активних лотів немає». */
export function lotsLabel(n: number): string {
  return n === 0 ? 'активних лотів немає' : `${n} ${plural(n, ['активний лот', 'активні лоти', 'активних лотів'])}`;
}

/** Те саме окремим рядком — з великої літери («Активних лотів немає»). */
export function lotsLine(n: number): string {
  const text = lotsLabel(n);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Другий рядок картки закладу: працівники й лоти (лоти призупиненого закладу приховано). */
export function venueCounts(v: Pick<PlatformVenue, 'active_staff_count' | 'active_lot_count' | 'status'>): string {
  const n = v.active_staff_count;
  const staff = `${n} ${plural(n, ['працівник', 'працівники', 'працівників'])}`;
  if (v.status === 'suspended') return `${staff} · лоти приховано`;
  return `${staff} · ${lotsLabel(v.active_lot_count)}`;
}

/** «Створено 15 грудня 2026». */
export function createdLabel(iso: string): string {
  const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
  const d = new Date(iso);
  return `Створено ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
