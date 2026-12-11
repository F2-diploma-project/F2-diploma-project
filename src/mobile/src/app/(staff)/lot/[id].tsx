import { useLocalSearchParams, useRouter } from 'expo-router';
import { lotsService } from '../../../data/services';
import { DraftLotScreen } from '../../../features/snap/DraftLotScreen';

export default function LotEditor() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/lots?tab=draft'));
  // dismissTo повертає на наявні «Лоти» й прибирає екрани між ними (результати, лот), а не додає нову копію вкладок.
  return <DraftLotScreen lotId={id} service={lotsService} onBack={back} onSaved={() => router.dismissTo('/lots?tab=draft')} onPublished={(lotId) => router.dismissTo(`/lots?published=${lotId}`)} />;
}
