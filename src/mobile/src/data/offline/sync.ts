/**
 * Відправка черги видач, коли є звʼязок (PRD 8, FR-8.14–8.17): по одній, від найстарішої, з тим самим ключем
 * дії — повтор сервер зарахує один раз. Відмова сервера переносить видачу в «Потребують уваги», тож черга
 * ніколи не зависає; мережа, 5xx і сплила сесія лишають дію в черзі; 429 відкладає відправку.
 */
import { reportError } from '../log';
import type { AttentionLog, AttentionReason } from './attention';
import type { ConnectionStore } from './connection';
import type { OfflineQueue, QueuedRedeem } from './queue';

export type SendResult =
  | { kind: 'ok' }
  | { kind: 'retry' }
  | { kind: 'wait'; seconds: number }
  | { kind: 'session' }
  | { kind: 'conflict'; reason: AttentionReason; at: string | null };

export interface SyncStatus {
  /** `idle` — нічого не відбувається; `sending` — відправляємо; `done` — щойно все відправлено. */
  phase: 'idle' | 'sending' | 'done';
  pending: number;
}

export interface Sync {
  run(): Promise<void>;
  status(): SyncStatus;
  /** Скинути «усе відправлено» (банер зник). */
  settle(): void;
  subscribe(listener: () => void): () => void;
  /** Запускати відправку щоразу, коли сервер відповів (звʼязок є). Повертає відписку. */
  start(): () => void;
}

export function createSync(deps: {
  queue: OfflineQueue;
  attention: AttentionLog;
  send: (action: QueuedRedeem) => Promise<SendResult>;
  connection: ConnectionStore;
  now?: () => number;
  /** Чия черга: якщо людина чи заклад змінилися посеред відправки, відправку зупиняємо. */
  scope?: () => unknown;
  /** Замовлення видано (цією дією чи іншим співробітником) — напр. позначити його виданим у копії. */
  onGivenOut?: (action: QueuedRedeem) => Promise<void>;
}): Sync {
  const now = deps.now ?? (() => Date.now());
  const listeners = new Set<() => void>();
  let status: SyncStatus = { phase: 'idle', pending: 0 };
  let running: Promise<void> | null = null;
  let pausedUntil = 0;
  const set = (next: SyncStatus) => {
    status = next;
    listeners.forEach((l) => l());
  };

  async function drain() {
    if (now() < pausedUntil) return;
    const owner = JSON.stringify(deps.scope?.() ?? null);
    let actions = await deps.queue.list();
    if (actions.length === 0) return;
    set({ phase: 'sending', pending: actions.length });
    while (actions.length > 0) {
      const [action] = actions;
      const result = await deps.send(action);
      // Вхід чи точка змінилися, поки йшов запит: дію не чіпаємо — її відправить власник.
      if (JSON.stringify(deps.scope?.() ?? null) !== owner) {
        set({ phase: 'idle', pending: 0 });
        return;
      }
      if (result.kind === 'retry' || result.kind === 'session' || result.kind === 'wait') {
        if (result.kind === 'wait') pausedUntil = now() + result.seconds * 1000;
        set({ phase: 'idle', pending: actions.length });
        return;
      }
      if (result.kind === 'conflict') {
        await deps.attention.add({ id: action.id, reason: result.reason, handed_over_at: action.handed_over_at, at: result.at, lot_name: action.lot_name, quantity: action.quantity });
      }
      await deps.queue.remove(action.id);
      if (result.kind === 'ok' || result.reason === 'used') await deps.onGivenOut?.(action);
      actions = await deps.queue.list();
      set({ phase: actions.length === 0 ? 'done' : 'sending', pending: actions.length });
    }
  }

  const run = () => {
    running ??= drain()
      .catch(async (error: unknown) => {
        // Збій сховища чи журналу: дії лишаються в черзі, спробуємо наступного разу; банер показує, скільки їх.
        reportError('offline.sync_failed', error);
        const pending = await deps.queue.list().then((left) => left.length, () => 0);
        set({ phase: 'idle', pending });
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  return {
    run,
    status: () => status,
    settle: () => status.phase === 'done' && set({ phase: 'idle', pending: 0 }),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      void run();
      return deps.connection.subscribe(() => {
        if (deps.connection.state() === 'online') void run();
      });
    },
  };
}
