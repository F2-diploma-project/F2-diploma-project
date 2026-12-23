import { useLocalSearchParams, useRouter } from 'expo-router';
import { lotsService } from '../../../data/services';
import { LotsScreen } from '../../../features/lots/LotsScreen';

export default function CashierLots() {
  const router = useRouter();
  const { published, count, tab } = useLocalSearchParams<{ published?: string; count?: string; tab?: 'active' | 'draft' | 'sold_out' }>();
  return (
    <LotsScreen
      key={`${published ?? ''}-${count ?? ''}-${tab ?? ''}`}
      service={lotsService}
      publishedLotId={published}
      publishedCount={count ? Number(count) : undefined}
      initialTab={tab}
      onOpenLot={(id) => router.push(`/lot/${id}`)}
      onOpenSurprise={(id) => router.push(`/surprise/${id}`)}
      onNewSurprise={() => router.push('/surprise/new')}
    />
  );
}
