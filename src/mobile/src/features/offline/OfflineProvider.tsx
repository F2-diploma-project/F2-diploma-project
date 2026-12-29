import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AttentionEntry, AttentionLog } from '../../data/offline/attention';
import type { Sync, SyncStatus } from '../../data/offline/sync';

interface Offline {
  sync: Sync | null;
  attention: AttentionLog | null;
}

const OfflineContext = createContext<Offline>({ sync: null, attention: null });

/** Відправка черги й журнал «Потребують уваги» для екранів персоналу (PRD 8); поза провайдером їх немає. */
export function OfflineProvider({ sync, attention, children }: { sync: Sync; attention: AttentionLog; children: ReactNode }) {
  return <OfflineContext.Provider value={{ sync, attention }}>{children}</OfflineContext.Provider>;
}

const IDLE: SyncStatus = { phase: 'idle', pending: 0 };
const never = () => () => undefined;

export function useSyncStatus(): { status: SyncStatus; settle: () => void } {
  const { sync } = useContext(OfflineContext);
  const status = useSyncExternalStore(sync?.subscribe ?? never, sync?.status ?? (() => IDLE));
  const settle = useCallback(() => sync?.settle(), [sync]);
  return { status, settle };
}

export function useAttention(): { entries: AttentionEntry[]; dismiss: (id: string) => void } {
  const { attention } = useContext(OfflineContext);
  const [entries, setEntries] = useState<AttentionEntry[]>([]);
  useEffect(() => {
    if (attention === null) return undefined;
    let current = true;
    const read = () => {
      void attention.list().then((list) => current && setEntries(list));
    };
    read();
    const off = attention.subscribe(read);
    return () => {
      current = false;
      off();
    };
  }, [attention]);
  return { entries, dismiss: (id) => void attention?.dismiss(id) };
}
