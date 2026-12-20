import { useIsFocused, useRouter } from 'expo-router';
import { platformService } from '../../../data/services';
import { ApiKeysScreen } from '../../../features/operator/ApiKeysScreen';

export default function Keys() {
  const router = useRouter();
  const focused = useIsFocused();
  return <ApiKeysScreen key={focused ? 'focused' : 'blurred'} service={platformService} onAdd={() => router.push('/keys/new')} />;
}
