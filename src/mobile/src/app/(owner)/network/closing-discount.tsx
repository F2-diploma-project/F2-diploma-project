import { useRouter } from 'expo-router';
import { networkService } from '../../../data/services';
import { CopyDiscountScreen } from '../../../features/network/CopyDiscountScreen';

/** «Знижка до закриття для всіх точок». */
export default function NetworkClosingDiscount() {
  const router = useRouter();
  return <CopyDiscountScreen service={networkService} onBack={() => router.back()} onClose={() => router.dismissTo('/network')} />;
}
