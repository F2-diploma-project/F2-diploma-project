/**
 * Черга видач, зроблених без звʼязку (PRD 8, FR-8.11–8.13). Лежить у захищеному сховищі телефона, бо містить
 * введений код: кожна дія — окремий запис (у захищеного сховища межа ~2 КБ на запис) плюс індекс ключів.
 * Черга належить парі (людина, заклад) і не стирається, коли сесія спливла: її відправлять після повторного входу.
 */
import type { KeyValueStorage } from '../api/storage';
import { PickupError, type PickupRef, type PickupService, type Redemption, type RedeemOptions } from '../pickup';
import type { ConnectionStore } from './connection';
import { parseOr, scopeKey, type SnapshotScope } from './snapshot';

export interface QueuedRedeem {
  /** Ключ дії (`client_action_id`): повтор сервер зарахує один раз. */
  id: string;
  order_id: string;
  ref: PickupRef;
  /** Коли касир фактично видав замовлення. */
  handed_over_at: string;
  allow_late: boolean;
  /** Для блоку «Потребують уваги»: що саме видано. */
  lot_name: string;
  quantity: number;
}

export interface OfflineQueue {
  add(action: QueuedRedeem): Promise<void>;
  /** Дії поточної пари, від найстарішої видачі. */
  list(): Promise<QueuedRedeem[]>;
  remove(id: string): Promise<void>;
  count(): Promise<number>;
  subscribe(listener: () => void): () => void;
}

const PREFIX = 'f2.offline.queue.';

export function createOfflineQueue(storage: KeyValueStorage, scope: () => SnapshotScope | null): OfflineQueue {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const base = () => {
    const s = scope();
    return s === null ? null : `${PREFIX}${scopeKey(s.login, s.venueId)}`;
  };
  async function index(key: string): Promise<string[]> {
    const raw = await storage.getItem(key);
    return parseOr<string[]>(raw, []);
  }
  // Запис і видалення йдуть по черзі: два одночасні `add` не перезапишуть індекс один одного.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };

  async function list(): Promise<QueuedRedeem[]> {
    const key = base();
    if (key === null) return [];
    const actions: QueuedRedeem[] = [];
    for (const id of await index(key)) {
      const raw = await storage.getItem(`${key}.${id}`);
      const action = parseOr<QueuedRedeem | null>(raw, null);
      if (action !== null) actions.push(action);
    }
    return actions.sort((a, b) => a.handed_over_at.localeCompare(b.handed_over_at));
  }

  return {
    add: (action) =>
      serial(async () => {
        const key = base();
        if (key === null) throw new Error('Черга без обраного закладу недоступна');
        const ids = await index(key);
        await storage.setItem(`${key}.${action.id}`, JSON.stringify(action));
        if (!ids.includes(action.id)) await storage.setItem(key, JSON.stringify([...ids, action.id]));
        notify();
      }),
    list,
    remove: (id) =>
      serial(async () => {
        const key = base();
        if (key === null) return;
        await storage.setItem(key, JSON.stringify((await index(key)).filter((x) => x !== id)));
        await storage.deleteItem(`${key}.${id}`);
        notify();
      }),
    count: async () => {
      const key = base();
      return key === null ? 0 : (await index(key)).length;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Обгортка сервісу видачі: якщо без звʼязку запит видачі впав на мережі, видача стає в чергу з тим самим
 * ключем дії й фактичним часом видачі; екран «Видано» дізнається про це з `queued: true`.
 */
export function withOfflineRedeem<S extends PickupService>(service: S, queue: OfflineQueue, connection: ConnectionStore, now: () => Date = () => new Date()): S {
  return {
    ...service,
    async redeem(ref: PickupRef, options?: RedeemOptions) {
      try {
        return await service.redeem(ref, options);
      } catch (error) {
        const { orderId, clientActionId, order } = options ?? {};
        const queueable = error instanceof PickupError && error.code === 'NETWORK' && connection.state() === 'offline';
        if (!queueable || orderId === undefined || clientActionId === undefined || order === undefined) throw error;
        const at = now().toISOString();
        const allowLate = options?.allowLate === true;
        await queue.add({ id: clientActionId, order_id: orderId, ref, handed_over_at: at, allow_late: allowLate, lot_name: order.lot_name, quantity: order.quantity });
        return { order_id: orderId, confirmation_code: order.confirmation_code, lot_name: order.lot_name, quantity: order.quantity, redeemed_at: at, late: allowLate, queued: true } satisfies Redemption;
      }
    },
  };
}
