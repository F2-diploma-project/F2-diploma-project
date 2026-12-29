import type { PhotoSource } from './types';
/**
 * Замовлення для персоналу — відповідають `docs/api/openapi.yaml` (`VenueOrder`, `GET /v1/venue/orders`).
 * Код підтвердження й QR-токен сюди не потрапляють ніколи: видача — лише через код від покупця.
 */
import type { OrderStatus } from './pickup';

export interface OfflineCheck {
  code: string;
  qr: string;
}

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
  /**
   * Відбитки коду й QR для видачі без звʼязку (PRD 8): лише для сьогоднішніх замовлень, що очікують видачі.
   * Сам код і токен сюди не потрапляють — за відбитком код не відновити.
   */
  offline_check: OfflineCheck | null;
  /** Лише для адміністратора: фіскальний чек (`FiscalReceipt`); у касира ключа немає. */
  fiscal_receipt?: OrderReceipt | null;
}

/** Стан чека для персоналу (`FiscalReceiptState`): `pending` — формується. */
export interface ReceiptState {
  status: 'pending' | 'issued' | 'failed';
  fiscal_number: string | null;
  receipt_url: string | null;
  issued_at: string | null;
  error_code: string | null;
}

/** Чек продажу з чеком повернення (`FiscalReceipt`). */
export interface OrderReceipt extends ReceiptState {
  refund: ReceiptState | null;
}

/** Мітка чека: колір + іконка + текст (правила дизайну). */
export function receiptTag(receipt: ReceiptState, kind: 'sale' | 'refund' = 'sale'): { label: string; icon: 'receipt_long' | 'schedule' | 'error'; tone: 'info' | 'neutral' | 'error' } {
  const prefix = kind === 'sale' ? 'Чек' : 'Чек повернення';
  if (receipt.status === 'issued') return { label: `${prefix} видано`, icon: 'receipt_long', tone: 'info' };
  if (receipt.status === 'failed') return { label: `${prefix} не видано`, icon: 'error', tone: 'error' };
  return { label: `${prefix} формується`, icon: 'schedule', tone: 'neutral' };
}

export type OrdersErrorCode = 'NOT_FOUND' | 'NOT_RETRYABLE' | 'ALREADY_REFUNDED' | 'FORBIDDEN' | 'NETWORK';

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
  /** «Спробувати ще раз» для чека, який не видано (лише адміністратор). */
  retryReceipt(orderId: string): Promise<OrderReceipt>;
  /** «Оформити повернення» (лише адміністратор). */
  refund(orderId: string): Promise<VenueOrder>;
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
