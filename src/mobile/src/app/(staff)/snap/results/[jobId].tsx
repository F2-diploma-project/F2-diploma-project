import { useLocalSearchParams, useRouter } from 'expo-router';
import { lotsService, menuService, recognitionService } from '../../../../data/services';
import { ResultsScreen } from '../../../../features/snap/ResultsScreen';

export default function SnapResults() {
  const router = useRouter();
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  return (
    <ResultsScreen
      jobId={jobId}
      recognition={recognitionService}
      lots={lotsService}
      menu={menuService}
      onOpenLot={(id) => router.push(`/lot/${id}`)}
      onSaved={() => router.dismissTo('/lots?tab=draft')}
      onPublished={(n) => router.dismissTo(`/lots?count=${n}`)}
      onClose={() => router.dismissTo('/lots?tab=draft')}
      onMakeSurprise={({ checked, suggested }) => router.push(`/surprise/new?items=${checked.join(',')}&suggested=${suggested.join(',')}`)}
    />
  );
}
