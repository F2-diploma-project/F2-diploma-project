/**
 * Лоти, видача, персонал і меню поверх клієнта API — ті самі інтерфейси, що й у заглушки (`mockStore.ts`).
 * Контракт — `docs/api/openapi.yaml`. Чого в API немає (одиниця), застосунок не вигадує; фото лота — окремим запитом `uploadPhoto`.
 */
import type { AnalyticsService, AnalyticsSummary, SalesJournal, SalesTrend, ShiftReport } from '../analytics';
import { MenuError, type Category, type MenuItem, type MenuService } from '../menu';
import type { ClosingDiscount, ClosingDiscountService } from '../closingDiscount';
import { PricingError, type PricingService, type PricingSettings } from '../pricing';
import { PickupError, type OrderPreview, type PickupRef, type PickupService, type Redemption } from '../pickup';
import { OrdersError, type OrderReceipt, type OrdersErrorCode, type OrdersService, type VenueOrder } from '../orders';
import { StaffError, type Staff, type StaffService } from '../staff';
import { LotError, type AllergenCode, type LotsService, type PhotoSource, type StaffLot, type SurpriseQuote, type VenueLotStatus } from '../types';
import { ApiRequestError, type ApiClient } from './client';
import type { QueuedRedeem } from '../offline/queue';
import type { SendResult } from '../offline/sync';

/** `VenueLot` з API (лише поля, які потрібні застосунку). */
interface VenueLot {
  description?: string | null;
  id: string;
  name: string;
  base_price_minor: number;
  quantity: number;
  pickup_from: string;
  pickup_to: string;
  allergens: AllergenCode[];
  is_bundle: boolean;
  bundle_items: { name: string; quantity: number }[];
  status: VenueLotStatus;
  below_cost?: boolean;
  /** Лише у відповіді адміністратору. */
  price_floor_minor?: number | null;
  version: number;
  /** Лот-сюрприз (PRD 4); старі відповіді без поля — звичайний лот. */
  is_surprise?: boolean;
  surprise_hint?: string | null;
  estimated_value_minor?: number | null;
  menu_item_ids?: string[];
  estimated_value_manual?: boolean;
  price_manual?: boolean;
  /** Фото: у сюрпризу — службова адреса фото пакунка (з токеном), у лота з меню — фото позиції. */
  photo_url?: string | null;
  /** Звичайна ціна: ціна позиції меню чи повна ціна набору; старі відповіді без поля — без знижки. */
  regular_price_minor?: number | null;
  /** «Знижка до закриття» (PRD 6); старі відповіді без полів — перемикача немає. */
  closing_discount?: boolean;
  closing_discount_percent?: number | null;
  next_price_minor?: number | null;
  next_price_at?: string | null;
}

interface VenueLotsPage {
  items: VenueLot[];
  next_cursor: string | null;
}

/**
 * Фото з відповіді API: службова адреса (`/v1/...`, фото пакунка сюрпризу) — з токеном персоналу, як фото закладу
 * в `platform.ts`; повна адреса — як є. Помилка токена — без фото, а не помилка екрана.
 */
export async function photoFromApi(client: ApiClient, url: string | null | undefined): Promise<PhotoSource | null> {
  if (!url) return null;
  if (!url.startsWith('/')) return url;
  try {
    return await client.authorized(url);
  } catch {
    return null;
  }
}

/** Найбільша сторінка, яку дозволяє API. */
const PAGE_LIMIT = 100;

/**
 * Одиниці у `VenueLot` немає: «шт.»/«набір». Звичайна ціна й фото — з позиції меню (у сюрпризу фото пакунка —
 * службова адреса, її передають уже з токеном, `photoFromApi`, R25).
 */
export function toStaffLot(v: VenueLot, photo: PhotoSource | null = null): StaffLot {
  return {
    id: v.id,
    name: v.name,
    ...(v.description ? { description: v.description } : {}),
    base_price_minor: v.base_price_minor,
    regular_price_minor: v.regular_price_minor ?? null,
    quantity: v.quantity,
    unit: v.is_bundle ? 'sets' : 'pcs',
    pickup_from: v.pickup_from,
    pickup_to: v.pickup_to,
    status: v.status,
    is_bundle: v.is_bundle,
    ...(v.is_bundle ? { bundle_items: v.bundle_items } : {}),
    ...(v.is_surprise === true
      ? {
          is_surprise: true,
          ...(v.surprise_hint ? { surprise_hint: v.surprise_hint } : {}),
          ...(typeof v.estimated_value_minor === 'number' ? { estimated_value_minor: v.estimated_value_minor } : {}),
          menu_item_ids: v.menu_item_ids ?? [],
          estimated_value_manual: v.estimated_value_manual === true,
          price_manual: v.price_manual === true,
        }
      : {}),
    allergens: v.allergens,
    version: v.version,
    ...(typeof v.closing_discount === 'boolean' && v.is_surprise !== true
      ? {
          closing_discount: v.closing_discount,
          closing_discount_percent: v.closing_discount_percent ?? null,
          next_price_minor: v.next_price_minor ?? null,
          next_price_at: v.next_price_at ?? null,
        }
      : {}),
    photo,
    ...(v.below_cost !== undefined ? { below_cost: v.below_cost } : {}),
    ...(v.price_floor_minor !== undefined ? { price_floor_minor: v.price_floor_minor } : {}),
  };
}

function toLotError(e: unknown): LotError {
  if (e instanceof ApiRequestError) {
    if (e.code === 'VERSION_CONFLICT') return new LotError('VERSION_CONFLICT');
    if (e.code === 'INVALID_STATE_TRANSITION') return new LotError('INVALID_STATE');
    if (e.code === 'LOT_HAS_ORDERS') return new LotError('LOT_HAS_ORDERS');
    if (e.code === 'INVALID_IMAGE') return new LotError('INVALID_IMAGE');
    if (e.code === 'IMAGE_TOO_LARGE') return new LotError('IMAGE_TOO_LARGE');
    if (e.code === 'LOT_NOT_DRAFT') return new LotError('LOT_NOT_DRAFT');
    if (e.status === 400) return new LotError('VALIDATION');
    if (e.status === 403) return new LotError('FORBIDDEN');
    if (e.status === 404) return new LotError('NOT_FOUND');
  }
  return new LotError('NETWORK');
}

async function lotCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toLotError(e);
  }
}

export function createApiLotsService(client: ApiClient): LotsService {
  const staffLot = async (v: VenueLot): Promise<StaffLot> => toStaffLot(v, await photoFromApi(client, v.photo_url));
  const all = async (status?: VenueLotStatus): Promise<StaffLot[]> => {
    const items: StaffLot[] = [];
    let cursor: string | null = null;
    do {
      const query = [status && `status=${status}`, `limit=${PAGE_LIMIT}`, cursor && `cursor=${encodeURIComponent(cursor)}`].filter(Boolean).join('&');
      const page: VenueLotsPage = await client.get<VenueLotsPage>(`/v1/venue/lots?${query}`);
      items.push(...(await Promise.all(page.items.map(staffLot))));
      cursor = page.next_cursor;
    } while (cursor);
    return items;
  };
  const lotPath = (id: string) => `/v1/venue/lots/${encodeURIComponent(id)}`;

  return {
    list: (status) => lotCall(() => all(status)),
    counts: () =>
      lotCall(async () => {
        const c: Record<VenueLotStatus, number> = { draft: 0, active: 0, sold_out: 0, withdrawn: 0 };
        for (const l of await all()) c[l.status] += 1;
        return c;
      }),
    get: (id) => lotCall(async () => staffLot(await client.get<VenueLot>(lotPath(id)))),
    create: (input) =>
      lotCall(async () => {
        const body = {
          name: input.name,
          base_price_minor: input.base_price_minor,
          quantity: input.quantity,
          // `pickup_from` в API обовʼязковий; якщо екран його не задав — видача від цієї хвилини.
          pickup_from: input.pickup_from ?? new Date().toISOString(),
          pickup_to: input.pickup_to,
          ...(input.allergens ? { allergens: input.allergens } : {}),
          ...(input.bundle_items ? { bundle_items: input.bundle_items } : {}),
          // «Звичайна ціна» набору чи лота поза меню — база «Знижки до закриття» (PRD 6), не нижча за ціну лота.
          ...(input.regular_price_minor && input.regular_price_minor >= input.base_price_minor
            ? { regular_price_minor: input.regular_price_minor }
            : {}),
        };
        return staffLot(await client.request<VenueLot>('POST', '/v1/venue/lots', body));
      }),
    update: (id, patch) => lotCall(async () => staffLot(await client.request<VenueLot>('PATCH', lotPath(id), patch))),
    publish: (id) => lotCall(async () => staffLot(await client.request<VenueLot>('POST', `${lotPath(id)}/publish`))),
    // «Скасувати» після публікації: назад у чернетки, поки лот ніхто не купив (інакше LOT_HAS_ORDERS).
    unpublish: (id) =>
      lotCall(async () => {
        await client.request<VenueLot>('POST', `${lotPath(id)}/unpublish`);
      }),
    quoteSurprise: (ids) => lotCall(() => client.request<SurpriseQuote>('POST', '/v1/venue/lots/surprise-quote', { menu_item_ids: ids })),
    // Назву й алергени сюрпризу складає сервер; тип лота визначає `is_surprise: true`.
    createSurprise: (input) => lotCall(async () => staffLot(await client.request<VenueLot>('POST', '/v1/venue/lots', { is_surprise: true, ...input }))),
    updateSurprise: (id, patch) => lotCall(async () => staffLot(await client.request<VenueLot>('PATCH', lotPath(id), patch))),
    uploadPhoto: (id, photo) =>
      lotCall(async () => {
        const form = new FormData();
        // React Native приймає файл як { uri, name, type }; тип сервер визначає за вмістом, імʼя не використовує.
        form.append('image', { uri: photo.uri, name: 'surprise.jpg', type: photo.mimeType } as unknown as Blob);
        return staffLot(await client.request<VenueLot>('PUT', `${lotPath(id)}/photo`, form));
      }),
    remove: (id) =>
      lotCall(async () => {
        await client.request<unknown>('DELETE', lotPath(id));
      }),
  };
}

type PickupCode = 'TOKEN_NOT_FOUND' | 'TOKEN_ALREADY_USED' | 'TOKEN_EXPIRED' | 'ORDER_REFUNDED';
const PICKUP_CODES: readonly string[] = ['TOKEN_NOT_FOUND', 'TOKEN_ALREADY_USED', 'TOKEN_EXPIRED', 'ORDER_REFUNDED'] satisfies PickupCode[];

function toPickupError(e: unknown): PickupError {
  if (e instanceof ApiRequestError) {
    if (PICKUP_CODES.includes(e.code)) {
      const at = e.details?.redeemed_at;
      return new PickupError(e.code as PickupCode, typeof at === 'string' ? at : null);
    }
    if (e.status === 429) return new PickupError('RATE_LIMITED');
  }
  return new PickupError('NETWORK');
}

async function pickupCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toPickupError(e);
  }
}

const refBody = (ref: PickupRef) => ('token' in ref ? { token: ref.token } : { confirmation_code: ref.confirmation_code });

/**
 * Відправка видачі з черги без звʼязку (PRD 8, FR-8.14): той самий ключ дії, `offline: true` і час видачі.
 * Відповідь сервера → що робити з дією (лишити, відкласти чи перенести в «Потребують уваги»).
 */
export function createApiOfflineSender(client: ApiClient): (action: QueuedRedeem) => Promise<SendResult> {
  return async (action) => {
    try {
      await client.request<Redemption>('POST', '/v1/venue/redemptions', {
        ...refBody(action.ref),
        client_action_id: action.id,
        order_id: action.order_id,
        offline: true,
        handed_over_at: action.handed_over_at,
        ...(action.allow_late ? { allow_late: true } : {}),
      });
      return { kind: 'ok' };
    } catch (e) {
      if (!(e instanceof ApiRequestError) || e.status === null || e.status >= 500) return { kind: 'retry' };
      const detail = (name: string) => (typeof e.details?.[name] === 'string' ? (e.details[name] as string) : null);
      if (e.code === 'SESSION_EXPIRED') return { kind: 'session' };
      if (e.status === 429) {
        const seconds = e.details?.retry_after_seconds;
        return { kind: 'wait', seconds: typeof seconds === 'number' && seconds > 0 ? seconds : 60 };
      }
      if (e.code === 'TOKEN_ALREADY_USED') return { kind: 'conflict', reason: 'used', at: detail('redeemed_at') };
      if (e.code === 'ORDER_REFUNDED') return { kind: 'conflict', reason: 'refunded', at: null };
      if (e.code === 'TOKEN_EXPIRED') return { kind: 'conflict', reason: 'window', at: detail('expired_at') };
      if (e.status === 400) return { kind: 'conflict', reason: 'stale', at: null };
      return { kind: 'conflict', reason: 'other', at: null };
    }
  };
}

export function createApiPickupService(client: ApiClient): PickupService {
  return {
    lookup: (ref) =>
      pickupCall(async () => {
        const { photo_url, ...rest } = await client.request<Omit<OrderPreview, 'photo'> & { photo_url: string | null }>('POST', '/v1/venue/redemptions/lookup', refBody(ref));
        return { ...rest, photo: await photoFromApi(client, photo_url) };
      }),
    redeem: (ref, { allowLate = false, clientActionId, orderId } = {}) =>
      pickupCall(() =>
        client.request<Redemption>('POST', '/v1/venue/redemptions', {
          ...refBody(ref),
          ...(allowLate ? { allow_late: true } : {}),
          ...(clientActionId ? { client_action_id: clientActionId } : {}),
          ...(orderId ? { order_id: orderId } : {}),
        }),
      ),
  };
}

function toStaffError(e: unknown): StaffError {
  if (e instanceof ApiRequestError) {
    if (e.code === 'LOGIN_TAKEN') return new StaffError('LOGIN_TAKEN');
    if (e.status === 400) return new StaffError('VALIDATION');
    if (e.status === 403) return new StaffError('FORBIDDEN');
    if (e.status === 404) return new StaffError('NOT_FOUND');
  }
  return new StaffError('NETWORK');
}

async function staffCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toStaffError(e);
  }
}

export function createApiStaffService(client: ApiClient): StaffService {
  const staffPath = (id: string) => `/v1/venue/staff/${encodeURIComponent(id)}`;
  return {
    list: (filter) =>
      staffCall(async () => {
        const query = filter?.is_active === undefined ? '' : `?is_active=${filter.is_active}`;
        return (await client.get<{ items: Staff[] }>(`/v1/venue/staff${query}`)).items;
      }),
    create: (input) => staffCall(() => client.request<Staff>('POST', '/v1/venue/staff', input)),
    update: (id, patch) => staffCall(() => client.request<Staff>('PATCH', staffPath(id), patch)),
    anonymize: (id) =>
      staffCall(async () => {
        await client.request<unknown>('POST', `${staffPath(id)}/anonymize`);
      }),
  };
}

/** `MenuItem` з API. */
interface ApiMenuItem {
  id: string;
  name: string;
  category_id: string;
  base_price_minor: number;
  allergens: AllergenCode[];
  photo_url: string | null;
  source?: MenuItem['source'];
  external_id?: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  /** Лише у відповіді адміністратору (у касира цих ключів немає). */
  cost_price_minor?: number | null;
  discount_percent?: number | null;
}

/** `photo_url` → `photo`; ідентифікатор позиції в касі застосунку не потрібен. Без `source` (старий сервер) — додана вручну. */
export function toMenuItem({ photo_url, source, external_id: _externalId, ...item }: ApiMenuItem): MenuItem {
  return { ...item, photo: photo_url, source: source ?? 'manual' };
}

function toMenuError(e: unknown): MenuError {
  if (e instanceof ApiRequestError) {
    if (e.code === 'VERSION_CONFLICT') return new MenuError('VERSION_CONFLICT');
    if (e.code === 'CATEGORY_NAME_TAKEN') return new MenuError('CATEGORY_NAME_TAKEN');
    if (e.code === 'CATEGORY_NOT_EMPTY') return new MenuError('CATEGORY_NOT_EMPTY');
    if (e.status === 400) return new MenuError('VALIDATION');
    if (e.status === 403) return new MenuError('FORBIDDEN');
    if (e.status === 404) return new MenuError('NOT_FOUND');
  }
  return new MenuError('NETWORK');
}

async function menuCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toMenuError(e);
  }
}

export function createApiMenuService(client: ApiClient): MenuService {
  const itemPath = (id: string) => `/v1/venue/menu-items/${encodeURIComponent(id)}`;
  const categoryPath = (id: string) => `/v1/venue/categories/${encodeURIComponent(id)}`;
  return {
    categories: () => menuCall(async () => (await client.get<{ items: Category[] }>('/v1/venue/categories')).items),
    list: (categoryId) =>
      menuCall(async () => {
        const query = categoryId ? `?category_id=${encodeURIComponent(categoryId)}` : '';
        return (await client.get<{ items: ApiMenuItem[] }>(`/v1/venue/menu-items${query}`)).items.map(toMenuItem);
      }),
    get: (id) => menuCall(async () => toMenuItem(await client.get<ApiMenuItem>(itemPath(id)))),
    create: (input) => menuCall(async () => toMenuItem(await client.request<ApiMenuItem>('POST', '/v1/venue/menu-items', input))),
    update: (id, patch) => menuCall(async () => toMenuItem(await client.request<ApiMenuItem>('PATCH', itemPath(id), patch))),
    remove: (id) =>
      menuCall(async () => {
        await client.request<unknown>('DELETE', itemPath(id));
      }),
    createCategory: (name) => menuCall(() => client.request<Category>('POST', '/v1/venue/categories', { name: name.trim() })),
    renameCategory: (id, name) => menuCall(() => client.request<Category>('PATCH', categoryPath(id), { name: name.trim() })),
    deleteCategory: (id) =>
      menuCall(async () => {
        await client.request<unknown>('DELETE', categoryPath(id));
      }),
  };
}

function toPricingError(e: unknown): PricingError {
  if (e instanceof ApiRequestError) {
    if (e.status === 400) return new PricingError('VALIDATION');
    if (e.status === 403) return new PricingError('FORBIDDEN');
  }
  return new PricingError('NETWORK');
}

async function pricingCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toPricingError(e);
  }
}

/** «Ціни лотів»: знижка закладу й мінімальна націнка (`/v1/venue/pricing-settings`). */
export function createApiPricingService(client: ApiClient): PricingService {
  const PATH = '/v1/venue/pricing-settings';
  return {
    get: () => pricingCall(() => client.get<PricingSettings>(PATH)),
    update: (patch) => pricingCall(() => client.request<PricingSettings>('PATCH', PATH, patch)),
  };
}

/** «Знижка до закриття»: вечірній розклад закладу (`/v1/venue/closing-discount`, PRD 6). */
export function createApiClosingDiscountService(client: ApiClient): ClosingDiscountService {
  const PATH = '/v1/venue/closing-discount';
  return {
    get: () => pricingCall(() => client.get<ClosingDiscount>(PATH)),
    save: (value) => pricingCall(() => client.request<ClosingDiscount>('PUT', PATH, value)),
  };
}

type ApiVenueOrder = Omit<VenueOrder, 'photo'> & { photo_url: string | null };
const fromApiOrder = async (client: ApiClient, { photo_url, ...rest }: ApiVenueOrder): Promise<VenueOrder> => ({ ...rest, photo: await photoFromApi(client, photo_url) });

function ordersErrorCode(e: unknown): OrdersErrorCode {
  if (!(e instanceof ApiRequestError)) return 'NETWORK';
  if (e.status === 404) return 'NOT_FOUND';
  if (e.status === 403) return 'FORBIDDEN';
  if (e.status === 409) return e.code === 'ORDER_ALREADY_REFUNDED' ? 'ALREADY_REFUNDED' : 'NOT_RETRYABLE';
  return 'NETWORK';
}

async function ordersCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new OrdersError(ordersErrorCode(e));
  }
}

/** Замовлення для персоналу: список «Очікують видачі» (його ж опитуємо) і деталі — без коду й токена. */
export function createApiOrdersService(client: ApiClient): OrdersService {
  return {
    list: () => ordersCall(async () => Promise.all((await client.get<{ orders: ApiVenueOrder[] }>('/v1/venue/orders')).orders.map((o) => fromApiOrder(client, o)))),
    get: (orderId) => ordersCall(async () => fromApiOrder(client, await client.get<ApiVenueOrder>(`/v1/venue/orders/${encodeURIComponent(orderId)}`))),
    retryReceipt: (orderId) => ordersCall(() => client.request<OrderReceipt>('POST', `/v1/venue/orders/${encodeURIComponent(orderId)}/fiscal-receipt/retry`)),
    refund: (orderId) => ordersCall(async () => fromApiOrder(client, await client.request<ApiVenueOrder>('POST', `/v1/venue/orders/${encodeURIComponent(orderId)}/refund`))),
  };
}

/** Аналітика адміністратора: показники й динаміка продажів (`/v1/venue/analytics/*`). */
export function createApiAnalyticsService(client: ApiClient): AnalyticsService {
  return {
    summary: (period) => client.get<AnalyticsSummary>(`/v1/venue/analytics/summary?${new URLSearchParams({ period }).toString()}`),
    salesTrend: (from, to) => client.get<SalesTrend>(`/v1/venue/analytics/sales-trend?${new URLSearchParams({ from, to }).toString()}`),
    sales: ({ from, to, state, cursor, limit }) => {
      const params = new URLSearchParams({ from, to });
      if (state) params.set('state', state);
      if (cursor) params.set('cursor', cursor);
      if (limit !== undefined) params.set('limit', String(limit));
      return client.get<SalesJournal>(`/v1/venue/analytics/sales?${params.toString()}`);
    },
    // Фото сюрпризу — службова адреса з токеном (R10), фото позиції меню — як є.
    shiftReport: async (date) => {
      const report = await client.get<ShiftReport>(`/v1/venue/analytics/shift-report${date ? `?${new URLSearchParams({ date }).toString()}` : ''}`);
      const items = await Promise.all(report.items.map(async (item) => ({ ...item, photo_url: typeof item.photo_url === 'string' ? await photoFromApi(client, item.photo_url) : item.photo_url })));
      return { ...report, items };
    },
    exportCsv: (from, to) => client.getText(`/v1/venue/analytics/export?${new URLSearchParams({ from, to }).toString()}`),
  };
}
