import { useRouter } from 'expo-router';
import { platformService } from '../../../data/services';
import { NewApiKeyScreen } from '../../../features/operator/NewApiKeyScreen';

export default function NewKey() {
  const router = useRouter();
  return <NewApiKeyScreen service={platformService} onClose={() => router.back()} onDone={() => router.back()} />;
}
