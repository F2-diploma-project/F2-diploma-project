import type { PhotoSource } from './types';
/**
 * Замовлення для персоналу — відповідають `docs/api/openapi.yaml` (`VenueOrder`, `GET /v1/venue/orders`).
 * Код підтвердження й QR-токен сюди не потрапляють ніколи: видача — лише через код від покупця.
 */
import type { OrderStatus } from './pickup';

export interface VenueOrder {
  order_id: string;
  lot_name: string;
  /** У API — `photo_url`; число — вбудоване тестове фото заглушки. */
  photo: PhotoSource | null;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  currency: 'UAH';
  pickup_from: string;
  pickup_to: string;
  purchased_at: string;
  status: OrderStatus;
  redeemed_at: string | null;
  /** Коли адміністратор оформив повернення; `null` — не повертали. */
  refunded_at: string | null;
  /** Вікно видачі перетинає сьогоднішній день закладу. */
  today: boolean;
  /** Вікно видачі вже закінчилося. */
  expired: boolean;
}

export type OrdersErrorCode = 'NOT_FOUND' | 'NETWORK';

export class OrdersError extends Error {
  constructor(public readonly code: OrdersErrorCode) {
    super(code);
  }
}

export interface OrdersService {
  /** Невидані замовлення закладу: сьогоднішні, прострочені сьогодні й майбутні. */
  list(): Promise<VenueOrder[]>;
  /** Одне замовлення свого закладу в будь-якому статусі. */
  get(orderId: string): Promise<VenueOrder>;
  /** Лише заглушка в режимі розробки: додати нове замовлення, щоб побачити картку без сервера. */
  simulateNew?(): Promise<void>;
}

/** Опитування раз на 15 с, поки застосунок відкритий (рішення Марії, 2026-12-15). */
export const POLL_INTERVAL_MS = 15_000;

/** Список «Очікують видачі» і цифра на вкладці — лише замовлення на сьогодні. */
export function pendingToday(orders: VenueOrder[]): VenueOrder[] {
  return orders.filter((o) => o.today);
}

/**
 * Нові замовлення — ті, яких не було в попередньому списку. `previous === null` — перший успішний тік
 * після входу: лише точка відліку, нічого не «вистрілює».
 */
export function newOrders(previous: VenueOrder[] | null, next: VenueOrder[]): VenueOrder[] {
  if (previous === null) return [];
  const known = new Set(previous.map((o) => o.order_id));
  return next.filter((o) => !known.has(o.order_id));
}
