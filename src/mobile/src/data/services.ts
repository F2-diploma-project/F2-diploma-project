/**
 * Звідки беруться вхід і профіль: тестові дані (за замовчуванням) чи справжній бекенд.
 * Перемикач — `EXPO_PUBLIC_DATA_SOURCE=api` і `EXPO_PUBLIC_API_URL` у `src/mobile/.env` (див. `.env.example`).
 * У режимі `api` через сервер ходять вхід, профіль, лоти, видача й замовлення, персонал і меню (категорії й позиції).
 * Snap & Sell (розпізнавання фото вітрини), аналітика, каса Poster (підключення, налаштування імпорту, журнал), фіскальні чеки Checkbox і «Ціни лотів» теж ідуть через сервер.
 */
import type { AnalyticsService } from './analytics';
import type { AuthService } from './auth';
import { createApiClient } from './api/client';
import { createApiAnalyticsService, createApiLotsService, createApiMenuService, createApiOfflineSender, createApiOrdersService, createApiPickupService, createApiClosingDiscountService, createApiPricingService, createApiStaffService } from './api/data';
import { createMockClosingDiscountService, type ClosingDiscountService } from './closingDiscount';
import { createApiFiscalService } from './api/fiscal';
import { createApiPosService } from './api/pos';
import { createApiRecognitionService } from './api/recognition';
import { createApiPlatformService } from './api/platform';
import { createApiNetworkService, createApiOperatorNetworkService } from './api/network';
import { createMockNetworkService, createMockOperatorNetworkService } from './mockNetwork';
import type { NetworkService, OperatorNetworkService } from './network';
import { createApiAuthService, createApiProfileService } from './api/services';
import { secureStorage } from './api/storage';
import { authService as mockAuthService } from './mockAuth';
import { createMockFiscalService } from './mockFiscal';
import { createMockPlatformService } from './mockPlatform';
import type { PlatformService } from './platform';
import type { MenuService } from './menu';
import { backend } from './mockStore';
import type { OrdersService, VenueOrder } from './orders';
import type { PickupService } from './pickup';
import type { FiscalService } from './fiscal';
import type { PosService } from './pos';
import type { PricingService } from './pricing';
import type { ProfileService } from './profile';
import type { RecognitionService } from './recognition';
import type { StaffService } from './staff';
import type { LotsService } from './types';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createOfflineLookup, withOfflineLookup } from './offline/check';
import { connection } from './offline/connection';
import { createAttentionLog } from './offline/attention';
import { createOfflineQueue, withOfflineRedeem, type QueuedRedeem } from './offline/queue';
import { withOfflineSession } from './offline/session';
import { createSync, type SendResult } from './offline/sync';
import { createSnapshotStore, withOffline } from './offline/snapshot';

/** Копія даних для роботи без інтернету (PRD 8); стирається під час виходу. */
export const offlineSnapshots = createSnapshotStore(AsyncStorage);
/** Черга видач без звʼязку (PRD 8): у захищеному сховищі, бо містить введений код. */
export const offlineQueue = createOfflineQueue(secureStorage, () => offlineSnapshots.scope());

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
  /** Відправка видачі з черги без звʼязку (PRD 8). */
  offlineSend: (action: QueuedRedeem) => Promise<SendResult>;
  auth: AuthService;
  profile: ProfileService;
  lots: LotsService;
  pickup: PickupService;
  orders: OrdersService;
  staff: StaffService;
  menu: MenuService;
  pos: PosService;
  pricing: PricingService;
  closingDiscount: ClosingDiscountService;
  recognition: RecognitionService;
  platform: PlatformService;
  analytics: AnalyticsService;
  fiscal: FiscalService;
  network: NetworkService;
  operatorNetworks: OperatorNetworkService;
}

function build(): Services {
  // Заглушка: «сервер» завжди приймає видачу з черги.
  if (dataSource.kind === 'mock') return { offlineSend: async () => ({ kind: 'ok' }), auth: mockAuthService, profile: backend.profile, lots: backend.lots, pickup: backend.pickup, orders: backend.orders, staff: backend.staff, menu: backend.menu, pos: backend.pos, pricing: backend.pricing, closingDiscount: createMockClosingDiscountService(), recognition: backend.recognition, platform: createMockPlatformService(), analytics: backend.analytics, fiscal: createMockFiscalService(), network: createMockNetworkService(), operatorNetworks: createMockOperatorNetworkService() };
  const client = createApiClient({ baseUrl: dataSource.baseUrl, storage: secureStorage });
  // Робота без інтернету (PRD 8): стан звʼязку — з кожного запиту; читання лотів, замовлень і меню мають копію.
  client.onNetworkState((state) => connection.report(state));
  const offline = { connection, snapshots: offlineSnapshots };
  // Копія даних належить парі (людина, заклад): заклад відомий після профілю й памʼятається для запуску без звʼязку.
  const session = withOfflineSession(createApiAuthService(client, secureStorage), createApiProfileService(client), { snapshots: offlineSnapshots, connection, secure: secureStorage });
  return {
    offlineSend: createApiOfflineSender(client),
    auth: session.auth,
    profile: session.profile,
    lots: withOffline(createApiLotsService(client), { list: (status) => `lots.list.${status}`, counts: () => 'lots.counts' }, offline),
    pickup: withOfflineRedeem(withOfflineLookup(createApiPickupService(client), createOfflineLookup({ snapshots: offlineSnapshots, storage: AsyncStorage }), connection, offlineQueue), offlineQueue, connection),
    orders: withOffline(createApiOrdersService(client), { list: () => 'orders.list' }, { ...offline, strip: ['fiscal_receipt'] }),
    staff: createApiStaffService(client),
    menu: withOffline(createApiMenuService(client), { categories: () => 'menu.categories', list: (categoryId) => `menu.list.${categoryId ?? 'all'}` }, offline),
    pos: createApiPosService(client),
    pricing: createApiPricingService(client),
    closingDiscount: createApiClosingDiscountService(client),
    recognition: createApiRecognitionService(client),
    platform: createApiPlatformService(client),
    analytics: createApiAnalyticsService(client),
    fiscal: createApiFiscalService(client),
    network: createApiNetworkService(client),
    operatorNetworks: createApiOperatorNetworkService(client),
  };
}

const services = build();
/** Журнал «Потребують уваги» й відправка черги без звʼязку (PRD 8). */
export const offlineAttention = createAttentionLog(AsyncStorage, () => offlineSnapshots.scope());
export const offlineSync = createSync({
  queue: offlineQueue,
  attention: offlineAttention,
  send: services.offlineSend,
  connection,
  scope: () => offlineSnapshots.scope(),
  // Відправлене замовлення в копії — уже видане, тож без звʼязку його не знайдуть як очікуване.
  onGivenOut: (action) =>
    offlineSnapshots.patch<VenueOrder[]>('orders.list', (orders) =>
      orders.map((o) => (o.order_id === action.order_id ? { ...o, status: 'picked_up', redeemed_at: action.handed_over_at } : o)),
    ),
});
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
export const posService = services.pos;
export const pricingService = services.pricing;
export const fiscalService = services.fiscal;
export const closingDiscountService = services.closingDiscount;
export const networkService = services.network;
export const operatorNetworkService = services.operatorNetworks;
