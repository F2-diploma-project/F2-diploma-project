import { useRouter } from 'expo-router';
import { networkService } from '../../../data/services';
import { ExportScreen } from '../../../features/analytics/ExportScreen';

/** Спільний експорт для бухгалтера: один файл по всіх точках, перша колонка — «Точка». */
export default function NetworkExport() {
  const router = useRouter();
  return <ExportScreen service={networkService} filePrefix="network-sales" venueColumn onBack={() => router.back()} onClose={() => router.dismissTo('/network')} />;
}
