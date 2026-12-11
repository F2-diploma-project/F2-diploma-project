import { useRouter } from 'expo-router';
import { recognitionService } from '../../../data/services';
import { CameraScreen } from '../../../features/snap/CameraScreen';

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : 'NETWORK');

export default function SnapCamera() {
  const router = useRouter();
  return (
    <CameraScreen
      onClose={() => router.back()}
      onPhoto={async (image) => {
        try {
          const { job_id } = await recognitionService.createJob(image);
          router.replace(`/snap/${job_id}`);
        } catch (e) {
          // «Забагато спроб» показує сам екран камери — людина лишається на ній і пробує знову.
          if (codeOf(e) === 'TOO_MANY_REQUESTS') throw e;
          router.replace(`/snap/failed?code=${codeOf(e)}`);
        }
      }}
    />
  );
}
