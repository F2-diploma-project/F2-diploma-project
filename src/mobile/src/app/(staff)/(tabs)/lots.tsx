import { useLocalSearchParams, useRouter } from 'expo-router';
import { lotsService } from '../../../data/services';
import { LotsScreen } from '../../../features/lots/LotsScreen';

export default function CashierLots() {
  const router = useRouter();
  const { published, count, tab, deleted } = useLocalSearchParams<{ published?: string; count?: string; tab?: 'active' | 'draft' | 'sold_out'; deleted?: string }>();
  return (
    <LotsScreen
      // `deleted` — мітка часу видалення чернетки: кожне видалення перечитує список і показує сповіщення.
      key={`${published ?? ''}-${count ?? ''}-${tab ?? ''}-${deleted ?? ''}`}
      service={lotsService}
      publishedLotId={published}
      publishedCount={count ? Number(count) : undefined}
      initialTab={tab}
      notice={deleted ? 'Чернетку видалено.' : undefined}
      onOpenLot={(id) => router.push(`/lot/${id}`)}
      onOpenSurprise={(id) => router.push(`/surprise/${id}`)}
      onNewSurprise={() => router.push('/surprise/new')}
    />
  );
}
