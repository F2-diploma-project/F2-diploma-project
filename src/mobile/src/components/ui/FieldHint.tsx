import { Text } from 'react-native';
import { useTheme } from '../../theme';

/**
 * Підказка чи помилка під полем (правило Марії, 2026-12-07): проміжок між полями завжди однаковий,
 * тому в підказки немає нижнього відступу — після неї лишається лише загальний проміжок форми.
 * Без тексту не рендеримо зовсім: порожнього місця під полем не лишаємо.
 */
export function FieldHint({ type = 'info', children, testID }: { type?: 'info' | 'error'; children?: string | null; testID?: string }) {
  const t = useTheme();
  if (!children) return null;
  const error = type === 'error';
  return (
    <Text
      testID={testID}
      accessibilityRole={error ? 'alert' : undefined}
      accessibilityLiveRegion={error ? 'polite' : undefined}
      style={[t.type.bodySmall, { color: error ? t.colors.error : t.colors.onSurfaceVariant, paddingHorizontal: t.space.lg, paddingTop: t.space.xs, paddingBottom: 0 }]}
    >
      {children}
    </Text>
  );
}
