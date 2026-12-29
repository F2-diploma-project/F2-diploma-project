/**
 * Перевірка коду чи QR без звʼязку (PRD 8, FR-8.7–8.9, FR-8.23): введене звіряється з відбитками
 * (`offline_check`) у сьогоднішній копії замовлень. Відбиток — перші 5 hex SHA-256, як на сервері (NFR-8.1):
 * за ним код не відновити, а остаточно код перевірить сервер, коли видачу буде відправлено.
 */
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import type { VenueOrder } from '../orders';
import { PickupError, type OrderPreview, type PickupRef } from '../pickup';
import type { ConnectionStore } from './connection';
import type { OfflineQueue } from './queue';
import { parseOr, scopeKey, type SnapshotStorage, type SnapshotStore } from './snapshot';

/**
 * Як на сервері: 10 невдалих кодів за хвилину (FR-8.9). Без звʼязку рахуються й невдалі QR: відбиток QR має лише
 * 20 біт, тож без ліміту підроблені QR можна було б сканувати, доки якийсь не збіжеться з чужим замовленням.
 */
export const OFFLINE_MISSES_LIMIT = 10;
const MISSES_WINDOW_MS = 60_000;

const sha256 = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);

/** Відбиток введеного коду (без дефіса) чи QR-токена для замовлення `orderId`. */
export async function fingerprintOf(orderId: string, ref: PickupRef): Promise<string> {
  const text = 'token' in ref ? `${orderId}:${await sha256(ref.token)}` : `${orderId}:${ref.confirmation_code.replace(/-/g, '')}`;
  return (await sha256(text)).slice(0, 5);
}

/** Чи `savedAt` того самого календарного дня закладу, що й `now`. */
export function isVenueToday(savedAt: string, now: Date, timezone: string): boolean {
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return day(new Date(savedAt)) === day(now);
}

export type OfflineLookup = (ref: PickupRef) => Promise<OrderPreview>;

export function createOfflineLookup(deps: { snapshots: SnapshotStore; storage: SnapshotStorage; now?: () => Date }): OfflineLookup {
  const now = deps.now ?? (() => new Date());

  const missesKey = () => {
    const scope = deps.snapshots.scope();
    return scope === null ? null : `f2.offline.misses.${scopeKey(scope.login, scope.venueId)}`;
  };
  async function recentMisses(): Promise<number[]> {
    const key = missesKey();
    const raw = key === null ? null : await deps.storage.getItem(key);
    const since = now().getTime() - MISSES_WINDOW_MS;
    return parseOr<number[]>(raw, []).filter((at) => at > since);
  }
  async function miss(): Promise<never> {
    const key = missesKey();
    if (key !== null) await deps.storage.setItem(key, JSON.stringify([...(await recentMisses()), now().getTime()]));
    throw new PickupError('TOKEN_NOT_FOUND');
  }

  return async (ref) => {
    const typed = 'confirmation_code' in ref;
    if ((await recentMisses()).length >= OFFLINE_MISSES_LIMIT) throw new PickupError('RATE_LIMITED');
    const scope = deps.snapshots.scope();
    const saved = await deps.snapshots.load<VenueOrder[]>('orders.list');
    if (saved === null || scope === null || !isVenueToday(saved.savedAt, now(), scope.timezone ?? 'Europe/Kyiv')) throw new PickupError('OFFLINE_NO_DATA');

    const matches: VenueOrder[] = [];
    for (const order of saved.data) {
      const check = order.offline_check;
      if (check === null || order.status !== 'awaiting_pickup') continue;
      if ((await fingerprintOf(order.order_id, ref)) === ('token' in ref ? check.qr : check.code)) matches.push(order);
    }
    if (matches.length > 1) throw new PickupError('OFFLINE_AMBIGUOUS');
    const [found] = matches;
    if (found === undefined) return miss();
    return {
      order_id: found.order_id,
      // Код із QR без звʼязку невідомий: у копії немає ні коду, ні токена.
      confirmation_code: typed ? ref.confirmation_code : '',
      lot_name: found.lot_name,
      photo: found.photo,
      is_surprise: false,
      surprise_hint: null,
      quantity: found.quantity,
      unit_price_minor: found.unit_price_minor,
      total_minor: found.total_minor,
      currency: found.currency,
      pickup_from: found.pickup_from,
      pickup_to: found.pickup_to,
      status: found.status,
      redeemed_at: found.redeemed_at,
      offline: true,
    };
  };
}

/**
 * Обгортка сервісу видачі: `lookup` при мережевій помилці без звʼязку перевіряє код за копією.
 * Помилки сервера при живому звʼязку («не знайдено», ліміт) не підміняються.
 */
export function withOfflineLookup<S extends { lookup(ref: PickupRef): Promise<OrderPreview> }>(
  service: S,
  offline: OfflineLookup,
  connection: ConnectionStore,
  queue?: Pick<OfflineQueue, 'list'>,
): S {
  // Замовлення, видане з цього телефона й ще не відправлене, — уже видане: удруге його не видаємо.
  const markQueued = async (order: OrderPreview): Promise<OrderPreview> => {
    const queued = (await queue?.list())?.find((a) => a.order_id === order.order_id);
    return queued === undefined || order.status !== 'awaiting_pickup' ? order : { ...order, status: 'picked_up', redeemed_at: queued.handed_over_at };
  };
  return {
    ...service,
    async lookup(ref: PickupRef) {
      try {
        return await markQueued(await service.lookup(ref));
      } catch (error) {
        if (error instanceof PickupError && error.code === 'NETWORK' && connection.state() === 'offline') return markQueued(await offline(ref));
        throw error;
      }
    },
  };
}
