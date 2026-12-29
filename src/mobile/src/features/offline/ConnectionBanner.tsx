import { View } from 'react-native';
import { Banner } from '../../components/ui';
import { formatTime } from '../../data/format';
import { connection, useConnection, type ConnectionStore } from '../../data/offline/connection';
import { useTheme } from '../../theme';

/** «Немає звʼязку · дані від 14:05» — час останньої відповіді сервера, тобто наскільки свіжі дані (PRD 8, FR-8.3). */
export function offlineText(lastSyncAt: string | null): string {
  return lastSyncAt === null ? 'Немає звʼязку' : `Немає звʼязку · дані від ${formatTime(lastSyncAt)}`;
}

/** Банер угорі вкладок «Лоти», «Видача», «Меню»: видно лише без звʼязку з сервером. */
export function ConnectionBanner({ store = connection }: { store?: ConnectionStore }) {
  const t = useTheme();
  const { state, lastSyncAt } = useConnection(store);
  if (state === 'online') return null;
  return (
    <View style={{ paddingHorizontal: t.space.lg, marginBottom: t.space.lg }}>
      <Banner kind="warn" icon="cloud_off" text={offlineText(lastSyncAt)} />
    </View>
  );
}
