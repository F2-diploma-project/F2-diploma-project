import { createContext, useMemo, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../theme';

/** Кнопка в ряду повідомляє, що її підпис не вмістився в один рядок. */
export const ButtonRowContext = createContext<{ reportWrapped: () => void } | null>(null);

/**
 * Дві дії поруч (напр. «Зберегти чернетку» + «Опублікувати»), однакової ширини, проміжок 12.
 * Якщо підпис хоч однієї кнопки поруч не вміщується в один рядок (великий системний шрифт, вузький екран),
 * кнопки стають одна під одною на всю ширину (рішення Марії, 2026-12-30). Ширша область — знову перевіряємо.
 */
export function ButtonRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const [stacked, setStacked] = useState<{ width: number } | null>(null);
  const [width, setWidth] = useState(0);
  const context = useMemo(() => ({ reportWrapped: () => setStacked((s) => s ?? { width }) }), [width]);
  const onLayout = (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout.width;
    setWidth(next);
    // Стало ширше, ніж коли ставили одна під одною (поворот, менший шрифт) — спробувати знову поруч.
    if (stacked && next > stacked.width) setStacked(null);
  };
  return (
    <ButtonRowContext.Provider value={stacked ? null : context}>
      <View
        testID="button-row"
        onLayout={onLayout}
        style={[{ flexDirection: stacked ? 'column' : 'row', gap: t.space.md }, style]}
      >
        {Array.isArray(children)
          ? children.map((child, i) => (child ? <View key={i} style={stacked ? null : { flex: 1 }}>{child}</View> : null))
          : <View style={stacked ? null : { flex: 1 }}>{children}</View>}
      </View>
    </ButtonRowContext.Provider>
  );
}
