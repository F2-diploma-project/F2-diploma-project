import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton, Banner, ConfirmDialog, EmptyState, Tag, Toast, TopBar, type TagTone } from '../../components/ui';
import { formatPrice, formatTime, imageSource } from '../../data/format';
import { OrdersError, type OrdersService, type VenueOrder } from '../../data/orders';
import { FiscalReceiptBlock } from './FiscalReceiptBlock';
import { size, space, useTheme } from '../../theme';

type Load = { state: 'loading' } | { state: 'ready'; order: VenueOrder } | { state: 'not_found' } | { state: 'error' };

interface Props {
  service: OrdersService;
  orderId: string;
  onClose: () => void;
  onScan: () => void;
  onManual: () => void;
  /** Адміністратор бачить «Оформити повернення» (касир — ні). */
  isAdmin?: boolean;
}

/** Статус — колір + іконка + текст (не лише колір). */
export function orderStatus(order: VenueOrder): { label: string; icon: IconName; tone: TagTone } {
  if (order.status === 'refunded') return { label: 'Повернено', icon: 'cached', tone: 'neutral' };
  if (order.status === 'picked_up') return { label: 'Видано', icon: 'check_circle', tone: 'neutral' };
  if (order.expired) return { label: 'Вікно минуло', icon: 'error', tone: 'error' };
  return { label: 'Очікує видачі', icon: 'schedule', tone: 'info' };
}

/**
 * Деталі замовлення з картки-сповіщення чи списку «Очікують видачі» (макет «28 Замовлення · деталі»).
 * Коду підтвердження тут немає й бути не може: видача — лише через QR чи код від покупця (рішення Марії, 2026-12-15).
 */
export function OrderDetailsScreen({ service, orderId, onClose, onScan, onManual, isAdmin = false }: Props) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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

  const refund = async (order: VenueOrder) => {
    setConfirmRefund(false);
    if (refunding) return;
    setRefunding(true);
    try {
      setLoad({ state: 'ready', order: { ...(await service.refund(order.order_id)), fiscal_receipt: order.fiscal_receipt } });
      setToast('Повернення оформлено.');
    } catch {
      setToast('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.');
    } finally {
      setRefunding(false);
    }
  };

  let body: React.ReactNode;
  let showActions = false;
  let canRefund = false;
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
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
          title="Немає звʼязку"
          text="Не вдалося завантажити замовлення. Перевірте звʼязок і спробуйте ще раз."
          actions={<AppButton variant="filled" label="Спробувати ще раз" onPress={reload} />}
        />
      </View>
    );
  } else {
    const { order } = load;
    const status = orderStatus(order);
    const window = `${formatTime(order.pickup_from)} до ${formatTime(order.pickup_to)}`;
    const deadline = order.today ? `Забрати сьогодні з ${window}` : `Забрати з ${window}`;
    showActions = order.status === 'awaiting_pickup';
    canRefund = isAdmin && order.status !== 'refunded';
    body = (
      <ScrollView contentContainerStyle={{ padding: t.space.lg, gap: t.space.lg }}>
        {showActions ? <Banner kind="info" icon="info" text="Попросіть у покупця QR-код або код. Без нього замовлення не видати." /> : null}
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
          <View style={styles.row}>
            <Tag testID="order-status" accessibilityLabel={`Статус: ${status.label}`} icon={status.icon} label={status.label} tone={status.tone} />
            <View style={styles.flex} />
            <Text style={[t.type.titleLarge, { color: c.primary }]}>{formatPrice(order.total_minor)}</Text>
          </View>
          <View style={[styles.row, { gap: t.space.md }]}>
            <View style={[styles.thumb, { borderRadius: t.radius.sm, backgroundColor: c.surfaceVariant }]}>
              {order.photo !== null ? <Image source={imageSource(order.photo)} style={styles.photo} accessibilityIgnoresInvertColors /> : <Icon name="image" color={c.onSurfaceVariant} size={t.size.iconSm} />}
            </View>
            <Text style={[t.type.titleMedium, styles.flex, { color: c.onSurface }]}>{order.lot_name}</Text>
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
        {order.fiscal_receipt ? <FiscalReceiptBlock receipt={order.fiscal_receipt} onRetry={() => service.retryReceipt(order.order_id)} /> : null}
        {canRefund ? <AppButton variant="text" label="Оформити повернення" color={c.error} onPress={() => setConfirmRefund(true)} disabled={refunding} /> : null}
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
          <AppButton variant="tonal" label="Ввести код вручну" icon="keyboard" onPress={onManual} />
        </View>
      ) : null}
      {toast ? (
        <View style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg }}>
          <Toast text={toast} />
        </View>
      ) : null}
      {load.state === 'ready' ? (
        <ConfirmDialog
          visible={confirmRefund}
          title="Оформити повернення?"
          text="Замовлення стане недійсним, система видасть чек повернення. Гроші покупцю повертає застосунок покупця."
          icon="cached"
          confirmLabel="Оформити"
          destructive
          onConfirm={() => void refund(load.order)}
          onCancel={() => setConfirmRefund(false)}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: size.thumbSm, height: size.thumbSm, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed' },
  plate: { width: size.plateSm, height: size.plateSm, alignItems: 'center', justifyContent: 'center' },
});
