import { createContext, useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { size, space, useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';

export interface NavItem {
  key: string;
  label: string;
  icon: IconName;
  /** Лічильник на пункті (Material 3 Badge); 0 чи відсутній — не показується, понад 99 — «99+». */
  badge?: number;
  /** Доступна назва лічильника, напр. «очікують видачі» → «Видача, очікують видачі: 3». */
  badgeLabel?: string;
}

const badgeText = (n: number) => (n > 99 ? '99+' : String(n));

/**
 * Ширина навігації: 264 (касир, 3 пункти) чи 388 (адміністратор, 5 пунктів), але не ширша за екран
 * мінус відступи 12 з боків — на iPhone 375 це 351 (П22 експертної оцінки).
 */
export function navWidth(itemCount: number, screenWidth: number): number {
  return Math.min(itemCount <= 3 ? size.navNarrow : size.navWide, screenWidth - space.md * 2);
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

/**
 * Висяча нижня навігація (рішення Марії 2026-12-30, варіант В2 «сегмент»): тональна доріжка `surface-variant`,
 * рівні пункти, активний — біла плашка `card` з іконкою й підписом `primary`.
 * `accessory` — кнопка камери: праворуч у тому ж ряду (касир) або над навігацією біля правого краю (`accessoryAbove`, адміністратор).
 */
export function BottomNav({ items, active, onPress, accessory, accessoryAbove = false }: { items: NavItem[]; active: string; onPress: (key: string) => void; accessory?: ReactNode; accessoryAbove?: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const bottom = useNavBottom();
  const width = navWidth(items.length, useWindowDimensions().width);
  return (
    <View testID="bottom-nav" pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      {accessoryAbove && accessory ? (
        // Відступ справа 16 від краю екрана (обгортка вже відступає на 12), 12 — до навігації.
        <View testID="camera-fab-above" pointerEvents="box-none" style={[styles.above, { paddingRight: t.space.lg - t.space.md, marginBottom: t.space.md }]}>{accessory}</View>
      ) : null}
      <View testID="bottom-nav-row" pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
      <View testID="bottom-nav-bar" accessibilityRole="tablist" style={[styles.bar, t.shadow.soft, { width, maxWidth: '100%', backgroundColor: c.surfaceVariant, borderRadius: t.radius.full, padding: t.size.navPad }]}>
        {items.map((item) => {
          const on = item.key === active;
          const fg = on ? c.primary : c.onSurfaceVariant;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityLabel={item.badge ? `${item.label}, ${item.badgeLabel ?? 'нових'}: ${item.badge}` : item.label}
              accessibilityState={{ selected: on }}
              onPress={() => onPress(item.key)}
              style={[styles.item, { minHeight: t.size.touchMin, paddingVertical: t.space.sm, borderRadius: t.radius.full, backgroundColor: on ? c.card : 'transparent' }]}
            >
              <View>
                <Icon name={item.icon} color={fg} />
                {item.badge ? (
                  <View
                    testID={`nav-badge-${item.key}`}
                    style={[styles.badge, { minWidth: t.size.badge, height: t.size.badge, borderRadius: t.radius.full, paddingHorizontal: t.size.badgePadX, backgroundColor: c.error }]}
                  >
                    <Text style={[t.type.labelSmall, { color: c.onError, lineHeight: t.size.badge }]}>{badgeText(item.badge)}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[t.type.labelSmall, styles.label, { color: fg }]}>{item.label}</Text>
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
  // Лічильник накладається на правий верхній кут іконки, як у Material 3.
  badge: { position: 'absolute', top: -space.xs, left: space.md, alignItems: 'center', justifyContent: 'center' },
  // Відступи 12 з боків (space.md).
  wrap: { position: 'absolute', left: space.md, right: space.md, alignItems: 'center' },
  bar: { flexDirection: 'row' },
  above: { alignSelf: 'stretch', alignItems: 'flex-end' },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2, gap: 2 },
  label: { textAlign: 'center' },
});
