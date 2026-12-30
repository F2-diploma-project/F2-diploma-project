import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../theme';

/**
 * Закріплена знизу головна дія екрана (рішення Марії, 2026-12-18): 16 від країв, 24 від нижнього краю чи безпечної зони,
 * 12 між кнопками, коли їх кілька одна під одною.
 */
export function BottomActions({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View
      testID="bottom-actions"
      style={[{ paddingHorizontal: t.space.lg, paddingTop: t.space.lg, paddingBottom: t.space.xl, gap: t.space.md }, style]}
    >
      {children}
    </View>
  );
}
