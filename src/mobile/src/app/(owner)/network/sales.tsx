import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { networkService } from '../../../data/services';
import { SalesJournalScreen } from '../../../features/analytics/SalesJournalScreen';

/** Зведений журнал продажів мережі: фільтр «Усі точки» / точка. */
export default function NetworkSales() {
  const router = useRouter();
  const [venues, setVenues] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let alive = true;
    networkService.network().then(
      (network) => alive && setVenues(network.venues),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return <SalesJournalScreen service={networkService} venues={venues} onBack={() => router.back()} onClose={() => router.dismissTo('/network')} />;
}
