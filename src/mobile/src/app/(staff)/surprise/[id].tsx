import { useLocalSearchParams, useRouter } from 'expo-router';
import { lotsService, menuService } from '../../../data/services';
import { SurpriseWizardScreen } from '../../../features/lots/SurpriseWizardScreen';

/** Зміна наявного сюрпризу з «Лотів». */
export default function EditSurprise() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/lots'));
  return (
    <SurpriseWizardScreen
      lots={lotsService}
      menu={menuService}
      lotId={id}
      onClose={close}
      onSaved={(lot, published) => router.dismissTo(published && lot.status === 'active' ? `/lots?published=${lot.id}` : '/lots?tab=draft')}
    />
  );
}
