/**
 * Копія даних на телефоні (PRD 8, FR-8.1): останні завантажені лоти, замовлення й меню з часом отримання.
 * Окремо для кожної пари (людина, заклад), без зайвих полів (напр. фіскального чека); стирається під час виходу.
 * AsyncStorage не шифрується, тож коду підтвердження й QR-токена тут немає ніколи.
 */
import type { ConnectionStore } from './connection';

export interface SnapshotStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

export interface SnapshotScope {
  login: string;
  venueId: string;
  /** Часовий пояс закладу: «сьогодні» для видачі без звʼязку рахується за ним (FR-8.23). */
  timezone?: string;
}

export interface Snapshot<T> {
  data: T;
  savedAt: string;
}

const PREFIX = 'f2.offline.snapshot.';

/** Пошкоджений запис у сховищі — як відсутній, а не збій усього офлайн-режиму. */
export function parseOr<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** FNV-1a (32 біт) як рядок `[a-z0-9]`: ключ не розкриває логін і підходить для будь-якого сховища. */
export function scopeKey(login: string, venueId: string): string {
  let hash = 0x811c9dc5;
  for (const ch of `${login}\u0000${venueId}`) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36) + venueId.length.toString(36) + login.length.toString(36);
}

export interface SnapshotStore {
  setScope(scope: SnapshotScope | null): void;
  scope(): SnapshotScope | null;
  save(name: string, data: unknown): Promise<void>;
  load<T>(name: string): Promise<Snapshot<T> | null>;
  /** Змінити дані копії, не змінюючи часу, коли її отримано. */
  patch<T>(name: string, change: (data: T) => T): Promise<void>;
  /** Стирає копію поточної пари (вихід). */
  clearScope(): Promise<void>;
}

export function createSnapshotStore(storage: SnapshotStorage, now: () => Date = () => new Date()): SnapshotStore {
  let current: SnapshotScope | null = null;
  const keyOf = (name: string) => (current === null ? null : `${PREFIX}${scopeKey(current.login, current.venueId)}.${name}`);
  return {
    setScope(scope) {
      current = scope;
    },
    scope: () => current,
    async save(name, data) {
      const key = keyOf(name);
      if (key === null) return;
      try {
        await storage.setItem(key, JSON.stringify({ data, savedAt: now().toISOString() }));
      } catch {
        // Повне сховище не заважає працювати онлайн: копії просто не буде.
      }
    },
    async load<T>(name: string) {
      const key = keyOf(name);
      if (key === null) return null;
      const raw = await storage.getItem(key);
      return parseOr<Snapshot<T> | null>(raw, null);
    },
    async patch<T>(name: string, change: (data: T) => T) {
      const key = keyOf(name);
      const saved = key === null ? null : parseOr<Snapshot<T> | null>(await storage.getItem(key), null);
      if (key === null || saved === null) return;
      await storage.setItem(key, JSON.stringify({ data: change(saved.data), savedAt: saved.savedAt }));
    },
    async clearScope() {
      if (current === null) return;
      const prefix = `${PREFIX}${scopeKey(current.login, current.venueId)}.`;
      const keys = (await storage.getAllKeys()).filter((k) => k.startsWith(prefix));
      await Promise.all(keys.map((k) => storage.removeItem(k)));
    },
  };
}

type AsyncMethod = (...args: never[]) => Promise<unknown>;

/** Прибирає поля, яким не місце в незашифрованій копії (напр. `fiscal_receipt`), на будь-якій глибині масиву. */
function stripped(value: unknown, fields: readonly string[]): unknown {
  if (fields.length === 0) return value;
  if (Array.isArray(value)) return value.map((v) => stripped(v, fields));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).filter(([k]) => !fields.includes(k)));
  }
  return value;
}

/**
 * Обгортка сервісу: перелічені методи читання онлайн працюють як були й оновлюють копію, а без звʼязку
 * (останній запит упав на мережі) повертають копію. Помилка сервера при живому звʼязку не підміняється.
 */
export function withOffline<S extends object>(
  service: S,
  reads: { [K in keyof S]?: S[K] extends AsyncMethod ? (...args: Parameters<S[K]>) => string : never },
  deps: { connection: ConnectionStore; snapshots: SnapshotStore; strip?: readonly string[] },
): S {
  const wrapped = { ...service };
  for (const name of Object.keys(reads) as (keyof S)[]) {
    const keyFor = reads[name] as ((...args: unknown[]) => string) | undefined;
    const original = service[name] as unknown as (...args: unknown[]) => Promise<unknown>;
    if (!keyFor || typeof original !== 'function') continue;
    const read = async (...args: unknown[]) => {
      const key = keyFor(...args);
      try {
        const result = await original.apply(service, args);
        await deps.snapshots.save(key, stripped(result, deps.strip ?? []));
        return result;
      } catch (error) {
        if (deps.connection.state() !== 'offline') throw error;
        const saved = await deps.snapshots.load(key);
        if (saved === null) throw error;
        // Запуск без звʼязку: «дані від …» — час збереженої копії.
        deps.connection.restore(saved.savedAt);
        return saved.data;
      }
    };
    (wrapped as Record<keyof S, unknown>)[name] = read;
  }
  return wrapped;
}
