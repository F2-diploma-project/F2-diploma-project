import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { lotsService } from '../../../data/services';
import { DraftLotScreen } from '../../../features/snap/DraftLotScreen';

export default function LotEditor() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/lots?tab=draft'));
  // dismissTo повертає на наявні «Лоти» й прибирає екрани між ними (результати, лот), а не додає нову копію вкладок.
  return <DraftLotScreen lotId={id} service={lotsService} admin={session?.role === 'admin'} onBack={back} onSaved={(status) => router.dismissTo(status === 'draft' ? '/lots?tab=draft' : '/lots?tab=active')} onPublished={(lotId) => router.dismissTo(`/lots?published=${lotId}`)} onDeleted={() => router.dismissTo(`/lots?tab=draft&deleted=${String(Date.now())}`)} />;
}
