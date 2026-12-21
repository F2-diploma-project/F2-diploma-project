import { useLocalSearchParams, useRouter } from 'expo-router';
import { PlatformError } from '../../../../../data/platform';
import { platformService } from '../../../../../data/services';
import { StaffError } from '../../../../../data/staff';
import { NewCashierScreen } from '../../../../../features/staff/NewCashierScreen';

/** «Новий адміністратор» — та сама форма, що «Новий касир», на `POST /v1/platform/venues/:id/admins`. */
export default function NewAdmin() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <NewCashierScreen
      title="Новий адміністратор"
      intro="Адміністратор увійде з цим логіном і паролем. Передайте їх особисто: пароль потім не буде видно."
      submitLabel="Додати адміністратора"
      service={{
        create: (input) =>
          platformService.addAdmin(id, input).catch((e: unknown) => {
            throw new StaffError(e instanceof PlatformError && e.code === 'LOGIN_TAKEN' ? 'LOGIN_TAKEN' : 'NETWORK');
          }),
      }}
      onClose={() => router.back()}
      onCreated={() => router.back()}
    />
  );
}
