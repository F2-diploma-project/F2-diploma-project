/**
 * Стан звʼязку з сервером (PRD 8, FR-8.2): не «чи є Wi-Fi», а чи відповідає наш сервер.
 * Мережева помилка запиту — `offline`, будь-яка відповідь (навіть помилка сервера) — `online`.
 */
import { useSyncExternalStore } from 'react';

export type ConnectionState = 'online' | 'offline';

export interface ConnectionStore {
  state(): ConnectionState;
  /** Час останньої відповіді сервера (ISO) — «дані від …» у банері; `null`, поки відповіді не було. */
  lastSyncAt(): string | null;
  report(state: ConnectionState): void;
  /** Відновити час синхронізації зі збереженої копії (запуск без звʼязку). */
  restore(lastSyncAt: string | null): void;
  subscribe(listener: () => void): () => void;
}

export function createConnectionStore(now: () => Date = () => new Date()): ConnectionStore {
  let state: ConnectionState = 'online';
  let lastSyncAt: string | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  return {
    state: () => state,
    lastSyncAt: () => lastSyncAt,
    report(next) {
      // Підписники дізнаються і про зміну стану, і про новий час синхронізації («дані від …»).
      const changed = next !== state || next === 'online';
      state = next;
      if (next === 'online') lastSyncAt = now().toISOString();
      if (changed) notify();
    },
    restore(at) {
      if (lastSyncAt === null && at !== null) {
        lastSyncAt = at;
        notify();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Один стан на застосунок: його оновлює клієнт API, читають банер і обгортки сервісів. */
export const connection = createConnectionStore();

export function useConnection(store: ConnectionStore = connection): { state: ConnectionState; lastSyncAt: string | null } {
  const state = useSyncExternalStore(store.subscribe, store.state);
  const lastSyncAt = useSyncExternalStore(store.subscribe, store.lastSyncAt);
  return { state, lastSyncAt };
}
