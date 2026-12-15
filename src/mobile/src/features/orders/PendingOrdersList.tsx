import { useMemo } from 'react';
import { ActivityIndicator, FlatList, Image, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../../components/icons/Icon';
import { formatPrice, formatTime, imageSource } from '../../data/format';
import type { VenueOrder } from '../../data/orders';
import { size, useTheme } from '../../theme';

interface Props {
  orders: VenueOrder[];
  loaded: boolean;
  onOpen: (orderId: string) => void;
  /** Місце під навігацією й кнопкою камери, щоб останній рядок зупинявся над ними. */
  bottomInset: number;
  /** Панель розгорнута на весь екран (сканер схований). */
  expanded?: boolean;
  /** Натискання чи жест на ручці панелі. */
  onToggle?: () => void;
}

/** Свайп по ручці: вгору — розгорнути, вниз — згорнути. */
const SWIPE = 24;

/** Рядок замовлення (компонент «Лот / рядок» у Figma): фото, назва × кількість, вікно видачі, сума. Без коду. */
function OrderRow({ order, onPress }: { order: VenueOrder; onPress: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const name = `${order.lot_name} × ${order.quantity}`;
  const sub = order.expired ? `Вікно минуло о ${formatTime(order.pickup_to)}` : `Сьогодні до ${formatTime(order.pickup_to)}`;
  const price = formatPrice(order.total_minor);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[name, price, sub].join(', ')}
      style={({ pressed }) => [styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.thumb, { borderRadius: t.radius.thumb, backgroundColor: c.surfaceVariant }]}>
        {order.photo !== null ? <Image source={imageSource(order.photo)} style={styles.photo} accessibilityIgnoresInvertColors /> : <Icon name="image" color={c.outline} />}
      </View>
      <View style={[styles.text, { gap: t.space.xs }]}>
        <Text style={[t.type.titleMedium, { color: c.onSurface }]} numberOfLines={2}>{name}</Text>
        {order.expired ? (
          <View testID="order-expired" style={[styles.pill, { backgroundColor: c.errorContainer, borderRadius: t.radius.full, gap: t.space.xs, paddingLeft: t.size.tagGap, paddingRight: t.space.sm }]}>
            <Icon name="error" color={c.onErrorContainer} size={t.size.iconXs} />
            <Text style={[t.type.labelMedium, { color: c.onErrorContainer }]}>{sub}</Text>
          </View>
        ) : (
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{sub}</Text>
        )}
      </View>
      <Text style={[t.type.titleLarge, { color: c.onSurface }]}>{price}</Text>
    </Pressable>
  );
}

/**
 * Список «Очікують видачі» під сканером (макети «26/27 Видача · очікують видачі»): замовлення на сьогодні,
 * найближче вікно першим, прострочені — внизу з позначкою. Оновлюється сам (опитування раз на 15 с).
 */
export function PendingOrdersList({ orders, loaded, onOpen, bottomInset, expanded = false, onToggle }: Props) {
  const t = useTheme();
  const c = t.colors;
  const title = orders.length > 0 ? `Очікують видачі · ${orders.length}` : 'Очікують видачі';
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > SWIPE / 2,
        onPanResponderRelease: (_, g) => {
          if ((g.dy < -SWIPE && !expanded) || (g.dy > SWIPE && expanded)) onToggle?.();
        },
      }),
    [expanded, onToggle],
  );
  return (
    <View style={[styles.sheet, { backgroundColor: c.screen, borderTopLeftRadius: t.radius.xl, borderTopRightRadius: t.radius.xl }]}>
      {onToggle ? (
        <Pressable
          {...pan.panHandlers}
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Згорнути список' : 'Розгорнути список'}
          style={[styles.handleZone, { height: t.size.sheetHeader }]}
        >
          <View style={{ width: t.size.dragHandleWidth, height: t.size.dragHandleHeight, borderRadius: t.radius.full, backgroundColor: c.onSurfaceVariant, opacity: 0.4 }} />
        </Pressable>
      ) : null}
      <FlatList
        data={orders}
        keyExtractor={(o) => o.order_id}
        contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingTop: onToggle ? 0 : t.space.lg, paddingBottom: bottomInset, gap: t.space.sm }}
        ListHeaderComponent={<Text accessibilityRole="header" style={[t.type.titleMedium, { color: c.onSurface }]}>{title}</Text>}
        ListEmptyComponent={
          loaded ? (
            <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>Замовлень на сьогодні поки немає. Нові з’являться тут самі — оновлювати екран не треба.</Text>
          ) : (
            <ActivityIndicator color={c.primary} accessibilityLabel="Завантажуємо замовлення" />
          )
        }
        renderItem={({ item }) => <OrderRow order={item} onPress={() => onOpen(item.order_id)} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, overflow: 'hidden' },
  handleZone: { alignItems: 'center', justifyContent: 'center' },
  card: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: size.thumbLg, height: size.thumbLg, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  text: { flex: 1, alignItems: 'flex-start' },
  pill: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2 },
});
