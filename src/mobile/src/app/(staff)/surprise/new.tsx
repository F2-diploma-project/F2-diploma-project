import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../../data/auth';
import { lotsService, menuService } from '../../../data/services';
import { SurpriseWizardScreen } from '../../../features/lots/SurpriseWizardScreen';

/** «Новий сюрприз» з «Лотів» (або зі Snap & Sell з позначеними позиціями `items=a,b`). */
export default function NewSurprise() {
  const router = useRouter();
  const { session } = useAuth();
  const { items, suggested } = useLocalSearchParams<{ items?: string; suggested?: string }>();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/lots'));
  return (
    <SurpriseWizardScreen
      lots={lotsService}
      menu={menuService}
      admin={session?.role === 'admin'}
      initialMenuItemIds={items ? items.split(',').filter(Boolean) : []}
      suggestedMenuItemIds={suggested ? suggested.split(',').filter(Boolean) : []}
      onClose={close}
      onSaved={(lot, published) => router.dismissTo(published ? `/lots?published=${lot.id}` : '/lots?tab=draft')}
    />
  );
}
