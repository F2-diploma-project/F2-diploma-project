import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { OfflineQueue } from '../../data/offline/queue';
import { newOrders, pendingToday, POLL_INTERVAL_MS, type OrdersService, type VenueOrder } from '../../data/orders';

/** Пачка нових замовлень з одного тіку — для картки-сповіщення і звуку. */
export interface FreshOrders {
  /** Росте з кожною пачкою: картка показується знову, навіть якщо замовлення ті самі за кількістю. */
  seq: number;
  orders: VenueOrder[];
}

export interface OrdersState {
  /** Список «Очікують видачі»: лише сьогоднішні. */
  pending: VenueOrder[];
  /** Цифра на вкладці «Видача». */
  pendingCount: number;
  /** Чи вдалося хоч раз отримати список (до того — показуємо завантаження, а не «порожньо»). */
  loaded: boolean;
  fresh: FreshOrders | null;
  /** Негайно оновити список (після видачі), не чекаючи тіку. */
  refresh: () => Promise<void>;
  /** Картку показано / закрито. */
  clearFresh: () => void;
}

const EMPTY: OrdersState = { pending: [], pendingCount: 0, loaded: false, fresh: null, refresh: async () => undefined, clearFresh: () => undefined };

const OrdersContext = createContext<OrdersState>(EMPTY);

/** Стан замовлень для екранів персоналу; поза провайдером — порожній (наприклад, в окремих тестах екранів). */
export function useOrders(): OrdersState {
  return useContext(OrdersContext);
}

interface Props {
  service: OrdersService;
  children: ReactNode;
  intervalMs?: number;
  /** Черга видач без звʼязку (PRD 8): видане звідти не показується як очікуване. */
  queue?: Pick<OfflineQueue, 'list' | 'subscribe'>;
}

/**
 * Опитує сервер раз на `intervalMs`, поки застосунок на передньому плані (рішення Марії: без push).
 * «Нове» — `order_id`, якого не було в попередньому списку; перший успішний тік — лише точка відліку.
 * Помилка мережі чи 429 — тік пропускається, попередній стан лишається. 401 обробляє клієнт API (оновлення токена або вихід).
 * Скидання стану при зміні сесії — через `key={session.login}` у макеті персоналу.
 */
export function OrdersProvider({ service, children, intervalMs = POLL_INTERVAL_MS, queue }: Props) {
  const [orders, setOrders] = useState<VenueOrder[] | null>(null);
  const [queued, setQueued] = useState<ReadonlySet<string>>(new Set());

  const [fresh, setFresh] = useState<FreshOrders | null>(null);
  const previous = useRef<VenueOrder[] | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);

  const tick = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    const run = (async () => {
      try {
        const next = await service.list();
        if (!alive.current) return;
        const added = newOrders(previous.current, next);
        previous.current = next;
        setOrders(next);
        if (added.length > 0) {
          seq.current += 1;
          setFresh({ seq: seq.current, orders: added });
        }
      } catch {
        // Мережа, 429 чи збій — наступний тік спробує знову; список і цифра лишаються як були.
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [service]);

  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      void tick();
      timer = setInterval(() => void tick(), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    // На старті стан буває 'unknown' (веб, тести) — опитуємо, якщо застосунок не у фоні.
    if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') start();
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => (state === 'active' ? start() : stop()));
    return () => {
      alive.current = false;
      stop();
      sub.remove();
    };
  }, [tick, intervalMs]);

  useEffect(() => {
    if (!queue) return undefined;
    let current = true;
    let before: ReadonlySet<string> = new Set();
    const read = () => {
      void queue.list().then((actions) => {
        if (!current) return;
        const now = new Set(actions.map((a) => a.order_id));
        // Видачу з черги відправлено — список зі старої копії оновлюємо одразу, а не за 15 с.
        if ([...before].some((id) => !now.has(id))) void tick();
        before = now;
        setQueued(now);
      });
    };
    read();
    const off = queue.subscribe(read);
    return () => {
      current = false;
      off();
    };
  }, [queue, tick]);

  const clearFresh = useCallback(() => setFresh(null), []);

  const value = useMemo<OrdersState>(() => {
    const pending = pendingToday(orders ?? []).filter((o) => !queued.has(o.order_id));
    return { pending, pendingCount: pending.length, loaded: orders !== null, fresh, refresh: tick, clearFresh };
  }, [orders, queued, fresh, tick, clearFresh]);

  return <OrdersContext.Provider value={value}>{children}</OrdersContext.Provider>;
}
