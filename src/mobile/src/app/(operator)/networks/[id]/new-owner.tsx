import { useLocalSearchParams, useRouter } from 'expo-router';
import { NetworkError } from '../../../../data/network';
import { operatorNetworkService } from '../../../../data/services';
import { StaffError } from '../../../../data/staff';
import { NewCashierScreen } from '../../../../features/staff/NewCashierScreen';

/** «Новий власник» — та сама форма, що «Новий касир», на `POST /v1/platform/networks/:id/owners`. */
export default function NewOwner() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <NewCashierScreen
      title="Новий власник"
      intro="Власник увійде з цим логіном і паролем і бачитиме всі точки мережі. Передайте їх особисто: пароль потім не буде видно."
      submitLabel="Додати власника"
      service={{
        create: (input) =>
          operatorNetworkService.addOwner(id, input).catch((e: unknown) => {
            throw new StaffError(e instanceof NetworkError && e.code === 'LOGIN_TAKEN' ? 'LOGIN_TAKEN' : 'NETWORK');
          }),
      }}
      onClose={() => router.back()}
      onCreated={() => router.back()}
    />
  );
}
