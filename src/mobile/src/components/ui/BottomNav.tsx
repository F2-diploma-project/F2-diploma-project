import { createContext, useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';

export interface NavItem {
  key: string;
  label: string;
  icon: IconName;
}

/**
 * Відступ навігації від низу екрана — 24, як у дизайн-системі (рішення Марії, 2026-12-07).
 * Раніше додавався до безпечної зони iPhone (34 + 12 = 46) — панель висіла надто високо.
 * Панель усе одно стоїть вище смуги «додому» (та займає нижні ~8 пт).
 */
function useNavBottom() {
  return useTheme().space.xl;
}

/** Чи стоїть кнопка камери над навігацією (адміністратор: 5 пунктів, поруч не влазить). */
const FabAboveContext = createContext(false);
export const BottomNavFabAbove = FabAboveContext.Provider;

/**
 * Скільки місця знизу займають навігація (і кнопка камери над нею в адміністратора) разом із проміжком 12 —
 * щоб останній рядок списку зупинявся над ними.
 */
export function useBottomNavInset() {
  const t = useTheme();
  const fabAbove = useContext(FabAboveContext);
  return useNavBottom() + t.size.navHeight + t.space.md + (fabAbove ? t.size.navHeight + t.space.md : 0);
}

/** Тінь «F2/Тінь м’яка» (y 8, розмиття 28, 8 %) — навігація й кнопка біля неї. */
export const SOFT_SHADOW = {
  shadowColor: '#0A2826',
  shadowOpacity: 0.08,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 8 },
  elevation: 6,
} as const;

/**
 * Висяча нижня навігація (варіант B): рівні пункти, активний залитий капсулою.
 * `accessory` — кнопка камери: праворуч у тому ж ряду (касир) або над навігацією біля правого краю (`accessoryAbove`, адміністратор).
 */
export function BottomNav({ items, active, onPress, accessory, accessoryAbove = false }: { items: NavItem[]; active: string; onPress: (key: string) => void; accessory?: ReactNode; accessoryAbove?: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const bottom = useNavBottom();
  const width = items.length <= 3 ? 264 : 388;
  return (
    <View testID="bottom-nav" pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      {accessoryAbove && accessory ? (
        // Відступ справа 16 від краю екрана (обгортка вже відступає на 12), 12 — до навігації.
        <View testID="camera-fab-above" pointerEvents="box-none" style={[styles.above, { paddingRight: t.space.lg - 12, marginBottom: t.space.md }]}>{accessory}</View>
      ) : null}
      <View testID="bottom-nav-row" pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
      <View accessibilityRole="tablist" style={[styles.bar, SOFT_SHADOW, { width, maxWidth: '100%', backgroundColor: c.card, borderRadius: t.radius.full, padding: 6 }]}>
        {items.map((item) => {
          const on = item.key === active;
          const fg = on ? c.onPrimaryContainer : c.onSurfaceVariant;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: on }}
              onPress={() => onPress(item.key)}
              style={[styles.item, { minHeight: t.size.touchMin, borderRadius: t.radius.full, backgroundColor: on ? c.primaryContainer : 'transparent' }]}
            >
              <Icon name={item.icon} color={fg} />
              <Text numberOfLines={1} style={[t.type.labelSmall, { color: fg }]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {accessoryAbove ? null : accessory}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12, alignItems: 'center' },
  bar: { flexDirection: 'row' },
  above: { alignSelf: 'stretch', alignItems: 'flex-end' },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 2, gap: 2 },
});
