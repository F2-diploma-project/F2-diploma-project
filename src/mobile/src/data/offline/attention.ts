/**
 * Журнал «Потребують уваги» (PRD 8, FR-8.10, FR-8.24): видачі, яких сервер не прийняв. Без коду замовлення —
 * лише що, коли й чому; лежить у звичайному сховищі пари (людина, заклад), поки касир не натисне «Зрозуміло».
 */
import { formatTime } from '../format';
import { scopeKey, type SnapshotScope, type SnapshotStorage } from './snapshot';

export type AttentionReason = 'used' | 'refunded' | 'window' | 'stale' | 'other';

export interface AttentionEntry {
  /** Ключ дії, яку не зараховано. */
  id: string;
  reason: AttentionReason;
  /** Час видачі касиром. */
  handed_over_at: string;
  /** `used` — коли видав інший; `window` — коли закінчилося вікно; інакше `null`. */
  at: string | null;
  lot_name: string;
  quantity: number;
}

export function attentionText(e: AttentionEntry): string {
  const mine = formatTime(e.handed_over_at);
  switch (e.reason) {
    case 'used':
      return `Це замовлення вже видав інший співробітник${e.at === null ? '' : ` о ${formatTime(e.at)}`}. Вашу видачу о ${mine} не зараховано.`;
    case 'refunded':
      return `Замовлення повернено покупцеві. Видачу о ${mine} не зараховано.`;
    case 'window':
      return `Вікно видачі закінчилося${e.at === null ? '' : ` о ${formatTime(e.at)}`}. Видачу о ${mine} не зараховано.`;
    case 'stale':
      return `Видачу не вдалося відправити вчасно. Видачу о ${mine} не зараховано. Зверніться до адміністратора.`;
    case 'other':
      return `Сервер не прийняв видачу. Видачу о ${mine} не зараховано. Зверніться до адміністратора.`;
  }
}

export interface AttentionLog {
  list(): Promise<AttentionEntry[]>;
  add(entry: AttentionEntry): Promise<void>;
  dismiss(id: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export function createAttentionLog(storage: SnapshotStorage, scope: () => SnapshotScope | null): AttentionLog {
  const listeners = new Set<() => void>();
  const key = () => {
    const s = scope();
    return s === null ? null : `f2.offline.attention.${scopeKey(s.login, s.venueId)}`;
  };
  async function list(): Promise<AttentionEntry[]> {
    const k = key();
    const raw = k === null ? null : await storage.getItem(k);
    return raw === null ? [] : (JSON.parse(raw) as AttentionEntry[]);
  }
  async function write(entries: AttentionEntry[]) {
    const k = key();
    if (k === null) return;
    if (entries.length === 0) await storage.removeItem(k);
    else await storage.setItem(k, JSON.stringify(entries));
    listeners.forEach((l) => l());
  }
  return {
    list,
    add: async (entry) => write([...(await list()).filter((e) => e.id !== entry.id), entry]),
    dismiss: async (id) => write((await list()).filter((e) => e.id !== id)),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
