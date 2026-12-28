import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, EmptyState, TopBar } from '../../components/ui';
import { IMAGE_PROBLEM_TEXT } from '../../data/recognition';
import { useTheme } from '../../theme';

/** Пояснення для кодів `error_code` завдання розпізнавання (`docs/api/openapi.yaml`). */
export const FAILURE_TEXT: Record<string, string> = {
  EMPTY_RESULT: 'На фото не видно позицій. Зробіть знімок ближче й при кращому світлі або додайте лот вручну.',
  IMAGE_CORRUPT: 'Фото пошкоджене. Зробіть новий знімок.',
  IMAGE_MISSING: 'Фото не дійшло до сервера. Зробіть новий знімок.',
  VISION_REJECTED: 'Сервіс розпізнавання не зміг обробити це фото. Спробуйте інший ракурс.',
  DAILY_LIMIT_REACHED: 'Ліміт розпізнавань на сьогодні вичерпано. Створіть чернетку вручну.',
  INVALID_IMAGE: IMAGE_PROBLEM_TEXT.TYPE,
  IMAGE_TOO_LARGE: IMAGE_PROBLEM_TEXT.SIZE,
  NETWORK: 'Немає звʼязку. Перевірте інтернет і спробуйте ще раз.',
};
const DEFAULT_TEXT = 'Не вдалося розпізнати фото. Спробуйте ще раз або додайте лот вручну.';

export function FailedScreen({ code, onRetry, onManual, onClose }: { code: string; onRetry: () => void; onManual: () => void; onClose: () => void }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.surface }]}>
      <TopBar title="Фото вітрини" onClose={onClose} />
      <View style={styles.center}>
        <EmptyState
          icon="no_photography"
          tone="error"
          title="Не вдалося розпізнати"
          text={FAILURE_TEXT[code] ?? DEFAULT_TEXT}
          actions={
            <>
              {code === 'DAILY_LIMIT_REACHED' ? (
                <AppButton icon="add" label="Додати лот вручну" onPress={onManual} />
              ) : (
                <>
                  <AppButton icon="photo_camera" label="Сфотографувати ще раз" onPress={onRetry} />
                  <AppButton variant="outlined" icon="add" label="Додати лот вручну" onPress={onManual} />
                </>
              )}
            </>
          }
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center' },
});
