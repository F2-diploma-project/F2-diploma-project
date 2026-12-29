import { useEffect } from 'react';
import { View } from 'react-native';
import { Banner } from '../../components/ui';
import { formatTime, plural } from '../../data/format';
import { connection, useConnection, type ConnectionStore } from '../../data/offline/connection';
import { useTheme } from '../../theme';
import { useAttention, useSyncStatus } from './OfflineProvider';

/** Скільки «Усе відправлено» лишається на екрані. */
export const DONE_MS = 3000;

/** «Немає звʼязку · дані від 14:05» — час останньої відповіді сервера, тобто наскільки свіжі дані (PRD 8, FR-8.3). */
export function offlineText(lastSyncAt: string | null): string {
  return lastSyncAt === null ? 'Немає звʼязку' : `Немає звʼязку · дані від ${formatTime(lastSyncAt)}`;
}

export function sendingText(n: number): string {
  return `Відправляємо ${n} ${plural(n, ['видачу', 'видачі', 'видач'])}…`;
}

/**
 * Один банер стану вгорі вкладок (PRD 8, FR-8.3, FR-8.15, FR-8.10), за важливістю: немає звʼязку → відправляємо →
 * потребують уваги → усе відправлено (зникає сам). Коли все гаразд — банера немає.
 */
export function ConnectionBanner({ store = connection }: { store?: ConnectionStore }) {
  const t = useTheme();
  const { state, lastSyncAt } = useConnection(store);
  const { status, settle } = useSyncStatus();
  const { entries } = useAttention();
  const done = status.phase === 'done';
  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(settle, DONE_MS);
    return () => clearTimeout(timer);
  }, [done, settle]);

  let banner: React.ReactNode = null;
  if (state === 'offline') banner = <Banner kind="warn" icon="cloud_off" text={offlineText(lastSyncAt)} />;
  else if (status.phase === 'sending') banner = <Banner kind="info" icon="sync" text={sendingText(status.pending)} />;
  else if (entries.length > 0) banner = <Banner kind="error" icon="error" text={`Видачі, що потребують уваги: ${entries.length}`} />;
  else if (done) banner = <Banner kind="ok" icon="check_circle" text="Усе відправлено" />;
  if (banner === null) return null;
  return <View style={{ paddingHorizontal: t.space.lg, marginBottom: t.space.lg }}>{banner}</View>;
}
