import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton, Banner, EmptyState, TopBar } from '../../components/ui';
import { formatPrice, formatTime, imageSource } from '../../data/format';
import { OrdersError, type OrdersService, type VenueOrder } from '../../data/orders';
import { size, space, useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'ready'; order: VenueOrder } | { state: 'not_found' } | { state: 'error' };

interface Props {
  service: OrdersService;
  orderId: string;
  onClose: () => void;
  onScan: () => void;
  onManual: () => void;
}

/** Статус — колір + іконка + текст (не лише колір). */
export function orderStatus(order: VenueOrder): { label: string; icon: IconName; tone: 'ok' | 'late' | 'done' } {
  if (order.status === 'picked_up') return { label: 'Видано', icon: 'check_circle', tone: 'done' };
  if (order.expired) return { label: 'Вікно минуло', icon: 'error', tone: 'late' };
  return { label: 'Очікує видачі', icon: 'schedule', tone: 'ok' };
}

/**
 * Деталі замовлення з картки-сповіщення чи списку «Очікують видачі» (макет «28 Замовлення · деталі»).
 * Коду підтвердження тут немає й бути не може: видача — лише через QR чи код від покупця (рішення Марії, 2026-12-15).
 */
export function OrderDetailsScreen({ service, orderId, onClose, onScan, onManual }: Props) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    service.get(orderId).then(
      (order) => alive && setLoad({ state: 'ready', order }),
      (e: unknown) => alive && setLoad(e instanceof OrdersError && e.code === 'NOT_FOUND' ? { state: 'not_found' } : { state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [service, orderId, reloadKey]);

  const reload = () => {
    setLoad({ state: 'loading' });
    setReloadKey((k) => k + 1);
  };

  let body: React.ReactNode;
  let showActions = false;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={c.primary} size="large" />
      </View>
    );
  } else if (load.state === 'not_found') {
    body = (
      <View style={styles.center}>
        <EmptyState icon="error" tone="error" title="Замовлення не знайдено" text="Такого замовлення в цьому закладі немає." />
      </View>
    );
  } else if (load.state === 'error') {
    body = (
      <View style={styles.center}>
        <EmptyState
          icon="cloud_off"
          title="Немає зв’язку"
          text="Не вдалося завантажити замовлення. Перевірте інтернет і спробуйте ще раз."
          actions={<AppButton variant="filled" label="Спробувати ще раз" onPress={reload} />}
        />
      </View>
    );
  } else {
    const { order } = load;
    const status = orderStatus(order);
    const look = {
      ok: { bg: c.primaryContainer, fg: c.onPrimaryContainer },
      late: { bg: c.errorContainer, fg: c.onErrorContainer },
      done: { bg: c.surfaceVariant, fg: c.onSurfaceVariant },
    }[status.tone];
    const window = `${formatTime(order.pickup_from)} до ${formatTime(order.pickup_to)}`;
    const deadline = order.today ? `Забрати сьогодні з ${window}` : `Забрати з ${window}`;
    showActions = order.status === 'awaiting_pickup';
    body = (
      <ScrollView contentContainerStyle={{ padding: t.space.lg, gap: t.space.lg }}>
        {showActions ? <Banner kind="info" icon="info" text="Попросіть у покупця QR-код або код. Без нього замовлення не видати." /> : null}
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.lg, gap: t.space.md }}>
          <View style={styles.row}>
            {/* Мітка — точні розміри мітки «Лишився останній» з LotCard; відрізняється лише колір. */}
            <View testID="order-status" accessibilityLabel={`Статус: ${status.label}`} style={[styles.pill, { backgroundColor: look.bg, borderRadius: t.radius.full, gap: t.space.xs }]}>
              <Icon name={status.icon} color={look.fg} size={14} />
              <Text style={[t.type.bodyMedium, { color: look.fg }]}>{status.label}</Text>
            </View>
            <View style={styles.flex} />
            <Text style={[t.type.titleLarge, { color: c.primary }]}>{formatPrice(order.total_minor)}</Text>
          </View>
          <View style={[styles.row, { gap: t.space.md }]}>
            <View style={[styles.thumb, { borderRadius: t.radius.sm, backgroundColor: c.surfaceVariant }]}>
              {order.photo !== null ? <Image source={imageSource(order.photo)} style={styles.photo} accessibilityIgnoresInvertColors /> : <Icon name="image" color={c.onSurfaceVariant} size={t.size.iconSm} />}
            </View>
            <Text style={[t.type.bodyLarge, styles.flex, { color: c.onSurface }]}>{order.lot_name}</Text>
            <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>× {order.quantity}</Text>
          </View>
          <View style={[styles.dashed, { borderColor: c.outlineVariant }]} />
          <View style={[styles.row, { backgroundColor: c.surfaceVariant, borderRadius: t.radius.lg, padding: t.space.sm, gap: t.space.sm }]}>
            <View style={[styles.plate, { backgroundColor: c.iconPlate, borderRadius: t.radius.sm }]}>
              <Icon name="schedule" color={c.onSurface} size={t.size.iconSm} />
            </View>
            <Text style={[t.type.bodyMedium, styles.flex, { color: c.onSurface }]}>
              {order.status === 'picked_up' && order.redeemed_at ? `Видано о ${formatTime(order.redeemed_at)}` : deadline}
            </Text>
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Замовлення" onClose={onClose} />
      <View style={styles.flex}>{body}</View>
      {showActions ? (
        <View style={{ paddingHorizontal: t.space.lg, paddingTop: t.space.lg, paddingBottom: t.space.xl, gap: t.space.md }}>
          <AppButton variant="filled" label="Сканувати QR-код" icon="qr_code_scanner" onPress={onScan} />
          <AppButton variant="tonal" label="Ввести код" icon="keyboard" onPress={onManual} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  // Мітка за макетом «27» (відступи Марії 2026-12-18): 8 / 10, текст body/medium.
  pill: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2, paddingLeft: 8, paddingRight: 10 },
  thumb: { width: size.thumbSm, height: size.thumbSm, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed' },
  plate: { width: size.plateSm, height: size.plateSm, alignItems: 'center', justifyContent: 'center' },
});
