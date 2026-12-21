/**
 * Звідки беруться вхід і профіль: тестові дані (за замовчуванням) чи справжній бекенд.
 * Перемикач — `EXPO_PUBLIC_DATA_SOURCE=api` і `EXPO_PUBLIC_API_URL` у `src/mobile/.env` (див. `.env.example`).
 * У режимі `api` через сервер ходять вхід, профіль, лоти, видача й замовлення, персонал і меню (категорії й позиції).
 * Snap & Sell (розпізнавання фото вітрини) і аналітика теж ідуть через сервер. Каса (підключення й імпорт меню) поки лише на заглушці (`mockStore.ts`) — на сервері
 * її ще немає. Стан каси — окремий сервіс `posService`: у режимі `api` він чесно каже «каса не підключена»,
 * бо позиції з сервера додані вручну, а не імпортовані з каси.
 */
import type { AnalyticsService } from './analytics';
import type { AuthService } from './auth';
import { createApiClient } from './api/client';
import { createApiAnalyticsService, createApiLotsService, createApiMenuService, createApiOrdersService, createApiPickupService, createApiStaffService } from './api/data';
import { createApiRecognitionService } from './api/recognition';
import { createApiPlatformService } from './api/platform';
import { createApiAuthService, createApiProfileService } from './api/services';
import { secureStorage } from './api/storage';
import { authService as mockAuthService } from './mockAuth';
import { createMockPlatformService } from './mockPlatform';
import type { PlatformService } from './platform';
import type { MenuService, PosService } from './menu';
import { backend } from './mockStore';
import type { OrdersService } from './orders';
import type { PickupService } from './pickup';
import type { ProfileService } from './profile';
import type { RecognitionService } from './recognition';
import type { StaffService } from './staff';
import type { LotsService } from './types';

export type DataSource = { kind: 'mock' } | { kind: 'api'; baseUrl: string };

export function resolveDataSource(source: string | undefined, apiUrl: string | undefined): DataSource {
  if (source !== 'api') return { kind: 'mock' };
  const baseUrl = (apiUrl ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) throw new Error('EXPO_PUBLIC_DATA_SOURCE=api, але не задано EXPO_PUBLIC_API_URL (див. src/mobile/.env.example)');
  return { kind: 'api', baseUrl };
}

// Expo підставляє EXPO_PUBLIC_* під час збирання — звертатися лише так, повним іменем.
export const dataSource = resolveDataSource(process.env.EXPO_PUBLIC_DATA_SOURCE, process.env.EXPO_PUBLIC_API_URL);

interface Services {
  auth: AuthService;
  profile: ProfileService;
  lots: LotsService;
  pickup: PickupService;
  orders: OrdersService;
  staff: StaffService;
  menu: MenuService;
  recognition: RecognitionService;
  platform: PlatformService;
  analytics: AnalyticsService;
}

function build(): Services {
  if (dataSource.kind === 'mock') return { auth: mockAuthService, profile: backend.profile, lots: backend.lots, pickup: backend.pickup, orders: backend.orders, staff: backend.staff, menu: backend.menu, recognition: backend.recognition, platform: createMockPlatformService(), analytics: backend.analytics };
  const client = createApiClient({ baseUrl: dataSource.baseUrl, storage: secureStorage });
  return {
    auth: createApiAuthService(client, secureStorage),
    profile: createApiProfileService(client),
    lots: createApiLotsService(client),
    pickup: createApiPickupService(client),
    orders: createApiOrdersService(client),
    staff: createApiStaffService(client),
    menu: createApiMenuService(client),
    recognition: createApiRecognitionService(client),
    platform: createApiPlatformService(client),
    analytics: createApiAnalyticsService(client),
  };
}

const services = build();
export const authService = services.auth;
export const profileService = services.profile;
export const lotsService = services.lots;
export const pickupService = services.pickup;
export const ordersService = services.orders;
export const staffService = services.staff;
export const menuService = services.menu;
export const recognitionService = services.recognition;
export const platformService = services.platform;
export const analyticsService = services.analytics;
/** Стан каси: на тестових даних — заглушка з Poster; з бекендом — «не підключено» (каси на сервері ще немає). */
export function posServiceFor(source: DataSource): PosService {
  if (source.kind === 'mock') return backend.pos;
  return { pos: async () => ({ connected: false, provider: null, import_time: null, import_before_close_min: null }) };
}

export const posService = posServiceFor(dataSource);
