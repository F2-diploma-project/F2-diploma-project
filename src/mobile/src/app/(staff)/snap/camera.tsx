import { useRouter } from 'expo-router';
import { backend } from '../../../data/mockStore';
import { dataSource } from '../../../data/services';
import { CameraScreen } from '../../../features/snap/CameraScreen';
import { SnapUnavailableScreen } from '../../../features/snap/SnapUnavailableScreen';

export default function SnapCamera() {
  const router = useRouter();
  // Розпізнавання є лише в заглушці: з сервером його лоти змішалися б зі справжніми.
  if (dataSource.kind === 'api') return <SnapUnavailableScreen onClose={() => router.back()} onManual={() => router.replace('/lot/new')} />;
  return (
    <CameraScreen
      onClose={() => router.back()}
      onPhoto={async (image) => {
        try {
          const { job_id } = await backend.recognition.createJob(image);
          router.replace(`/snap/${job_id}`);
        } catch {
          router.replace('/snap/failed?code=NETWORK');
        }
      }}
    />
  );
}
