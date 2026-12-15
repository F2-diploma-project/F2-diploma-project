import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { recognitionService } from '../../../data/services';
import { RecognizeScreen } from '../../../features/snap/RecognizeScreen';

export default function SnapRecognize() {
  const router = useRouter();
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const onResult = useCallback((id: string) => router.replace(`/snap/results/${id}`), [router]);
  const onFailed = useCallback((code: string) => router.replace(`/snap/failed?code=${code}`), [router]);
  return <RecognizeScreen jobId={jobId} service={recognitionService} onResult={onResult} onFailed={onFailed} onBack={() => router.dismissTo('/lots?tab=draft')} />;
}
