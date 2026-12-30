import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/icons/Icon';
import { AppButton, Banner, EmptyState, Tag, TopBar } from '../../components/ui';
import { formatPrice, formatTime, imageSource } from '../../data/format';
import { nameBesideSurpriseTag } from '../../data/surprise';
import { isLate, PickupError, type OrderPreview, type PickupRef, type PickupService, type Redemption } from '../../data/pickup';
import { useConnection } from '../../data/offline/connection';
import { size, space, useTheme } from '../../theme';

type Load =
  | { state: 'loading' }
  | { state: 'ready'; order: OrderPreview }
  | { state: 'not_found' }
  | { state: 'error'; code: 'NETWORK' | 'RATE_LIMITED' | 'OFFLINE_NO_DATA' | 'OFFLINE_AMBIGUOUS' };

interface Props {
  service: PickupService;
  pickupRef: PickupRef;
  onIssued: (r: Redemption) => void;
  onClose: () => void;
  onScan: () => void;
  onManual: () => void;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

function lookupErrorCode(e: unknown): Extract<Load, { state: 'error' }>['code'] {
  if (e instanceof PickupError && (e.code === 'RATE_LIMITED' || e.code === 'OFFLINE_NO_DATA' || e.code === 'OFFLINE_AMBIGUOUS')) return e.code;
  return 'NETWORK';
}

/** Тексти помилок перегляду; `OFFLINE_*` — без звʼязку (PRD 8, FR-8.23). */
const ERROR_TEXT: Record<Extract<Load, { state: 'error' }>['code'], { icon: IconName; title: string; text: string }> = {
  NETWORK: { icon: 'cloud_off', title: 'Немає звʼязку', text: 'Не вдалося перевірити замовлення. Перевірте звʼязок і спробуйте ще раз.' },
  RATE_LIMITED: { icon: 'timer', title: 'Забагато спроб', text: 'Зачекайте хвилину й спробуйте ще раз.' },
  OFFLINE_NO_DATA: { icon: 'cloud_off', title: 'Немає замовлень на сьогодні', text: 'Підключіться до інтернету, щоб завантажити замовлення.' },
  OFFLINE_AMBIGUOUS: { icon: 'cloud_off', title: 'Не вдалося перевірити код', text: 'Код підходить до кількох замовлень. Дочекайтеся звʼязку.' },
};

function ActionButton({ label, onPress, mode, icon, busy }: { label: string; onPress: () => void; mode: 'filled' | 'outlined'; icon?: IconName; busy: boolean }) {
  return <AppButton variant={mode} label={label} onPress={onPress} icon={icon} disabled={busy} loading={busy && mode === 'filled'} />;
}

/** Перегляд замовлення перед видачею (`lookup`) і сама видача (`redeem`). */
export function OrderScreen({ service, pickupRef, onIssued, onClose, onScan, onManual }: Props) {
  const t = useTheme();
  const c = t.colors;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const { state: network } = useConnection();
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  // Захист від подвійної видачі: другий натиск під час запиту ігнорується ще до оновлення стану.
  const inFlight = useRef(false);
  // Один ключ дії на екран (PRD 8): повтор після обриву звʼязку сервер упізнає й не зарахує вдруге.
  const actionKey = useRef<string | null>(null);
  actionKey.current ??= randomUUID();

  useEffect(() => {
    let alive = true;
    service.lookup(pickupRef).then(
      (order) => alive && setLoad({ state: 'ready', order }),
      (e: unknown) => {
        if (!alive) return;
        if (e instanceof PickupError && e.code === 'TOKEN_NOT_FOUND') setLoad({ state: 'not_found' });
        else setLoad({ state: 'error', code: lookupErrorCode(e) });
      },
    );
    return () => {
      alive = false;
    };
  }, [service, pickupRef, reloadKey]);

  const reload = () => {
    setLoad({ state: 'loading' });
    setReloadKey((k) => k + 1);
  };

  const issue = async (allowLate: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const order = load.state === 'ready' ? load.order : undefined;
      onIssued(await service.redeem(pickupRef, { allowLate, clientActionId: actionKey.current ?? undefined, orderId: order?.order_id, order }));
    } catch (e: unknown) {
      // Стан змінився між переглядом і видачею (видали з іншої каси, минув термін) — показуємо актуальний.
      if (e instanceof PickupError && (e.code === 'TOKEN_ALREADY_USED' || e.code === 'TOKEN_EXPIRED' || e.code === 'ORDER_REFUNDED')) reload();
      else setLoad({ state: 'error', code: e instanceof PickupError && e.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'NETWORK' });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  let actions: React.ReactNode[] = [];
  if (load.state === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel="Завантажуємо" color={c.primary} size="large" />
        <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant, marginTop: t.space.lg }]}>Шукаємо замовлення…</Text>
      </View>
    );
  } else if (load.state === 'not_found') {
    body = (
      <View style={styles.center}>
        <EmptyState
          icon="error"
          tone="error"
          title="Код не знайдено"
          text={network === 'offline' ? 'Серед збережених замовлень на сьогодні такого коду немає. Перевірте код або дочекайтеся звʼязку.' : 'Такого замовлення в цьому закладі немає. Перевірте, чи покупець показує код саме вашого закладу.'}
          actions={
            <>
              <ActionButton label="Сканувати ще раз" onPress={onScan} mode="filled" icon="qr_code_scanner" busy={busy} />
              <ActionButton label="Ввести код вручну" onPress={onManual} mode="outlined" icon="keyboard" busy={busy} />
            </>
          }
        />
      </View>
    );
  } else if (load.state === 'error') {
    const shown = ERROR_TEXT[load.code];
    body = (
      <View style={styles.center}>
        <EmptyState
          icon={shown.icon}
          title={shown.title}
          text={shown.text}
          actions={
            <>
              <ActionButton label="Спробувати ще раз" onPress={reload} mode="filled" busy={busy} />
              <ActionButton label="Сканувати ще раз" onPress={onScan} mode="outlined" icon="qr_code_scanner" busy={busy} />
            </>
          }
        />
      </View>
    );
  } else {
    const { order } = load;
    const now = new Date();
    const late = isLate(order, now);
    const until = formatTime(order.pickup_to);
    let banner: React.ReactNode;
    if (order.status === 'refunded') {
      banner = <Banner kind="warn" icon="cached" text="Замовлення повернено. Видавати його не потрібно." />;
      actions = [
        <ActionButton key="Сканувати наступне" label="Сканувати наступне" onPress={onScan} mode="filled" icon="qr_code_scanner" busy={busy} />,
      ];
    } else if (order.status === 'picked_up') {
      const at = order.redeemed_at ?? order.pickup_to;
      const when = sameDay(new Date(at), now) ? `сьогодні о ${formatTime(at)}` : `о ${formatTime(at)}`;
      banner = <Banner kind="warn" icon="warning" text={`Це замовлення вже видано ${when}. Повторно видати не можна.`} />;
      actions = [
        <ActionButton key="Сканувати наступне" label="Сканувати наступне" onPress={onScan} mode="filled" icon="qr_code_scanner" busy={busy} />,
      ];
    } else if (late) {
      banner = <Banner kind="warn" icon="warning" text={`Час видачі минув о ${until}. Перевірте, чи замовлення ще є і чи воно придатне.`} />;
      actions = [
        <ActionButton key="Усе одно видати" label="Усе одно видати" onPress={() => issue(true)} mode="filled" busy={busy} />,
        <ActionButton key="Не видавати" label="Не видавати" onPress={onClose} mode="outlined" busy={busy} />,
      ];
    } else {
      banner = <Banner kind="ok" icon="check_circle" text="Оплачено. Можна видавати." />;
      actions = [
        <ActionButton key="Видати замовлення" label="Видати замовлення" onPress={() => issue(false)} mode="filled" icon="check" busy={busy} />,
      ];
    }
    const deadline =
      late
        ? `Треба було забрати до ${until}`
        : sameDay(new Date(order.pickup_to), now)
          ? `Забрати сьогодні до ${until}`
          : `Забрати до ${until}`;
    body = (
      <ScrollView contentContainerStyle={{ padding: t.space.lg, gap: t.space.md }}>
        {banner}
        <View style={[styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}>
          <View style={styles.row}>
            <Text style={[t.type.titleMedium, styles.flex, { color: c.onSurface }]}>{order.confirmation_code === '' ? 'Замовлення за QR-кодом' : `Код ${order.confirmation_code}`}</Text>
            <Text style={[t.type.titleLarge, { color: c.primary }]}>{formatPrice(order.total_minor)}</Text>
          </View>
          <View style={[styles.row, { gap: t.space.md }]}>
            <View style={[styles.thumb, { borderRadius: t.radius.sm, backgroundColor: c.surfaceVariant }]}>
              {order.photo !== null ? <Image source={imageSource(order.photo)} style={styles.photo} accessibilityIgnoresInvertColors /> : <Icon name="image" color={c.onSurfaceVariant} size={t.size.iconSm} />}
            </View>
            {/* Сюрприз: мітка «Сюрприз» і категорія, без переліку позицій (PRD 4.13.2; поруч із міткою слово не повторюємо). */}
            <View style={[styles.flex, { gap: t.space.xs }]}>
              <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{order.is_surprise ? nameBesideSurpriseTag(order.lot_name) : order.lot_name}</Text>
              {order.is_surprise ? (
                <View style={styles.tagRow}>
                  <Tag testID="surprise-tag" icon="shopping_bag" label="Сюрприз" tone="info" />
                </View>
              ) : null}
              {/* Знайдено за копією без звʼязку (PRD 8, FR-8.8): остаточно код перевірить сервер. */}
              {order.offline === true ? (
                <View style={styles.tagRow}>
                  <Tag testID="offline-tag" icon="cloud_off" label="Перевірено без звʼязку" tone="neutral" />
                </View>
              ) : null}
            </View>
            <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>× {order.quantity}</Text>
            <Text style={[t.type.bodyMedium, { color: c.onSurface }]}>{formatPrice(order.total_minor)}</Text>
          </View>
          <View style={[styles.dashed, { borderColor: c.outlineVariant }]} />
          <View style={[styles.row, { backgroundColor: c.surfaceVariant, borderRadius: t.radius.lg, padding: t.space.sm, gap: t.space.sm }]}>
            <View style={[styles.plate, { backgroundColor: c.iconPlate, borderRadius: t.radius.sm }]}>
              <Icon name="schedule" color={c.onSurface} size={t.size.iconSm} />
            </View>
            <Text style={[t.type.bodyMedium, styles.flex, { color: c.onSurface }]}>{deadline}</Text>
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Замовлення" onClose={onClose} />
      <View style={styles.flex}>{body}</View>
      {actions.length ? <View style={{ padding: t.space.lg, gap: t.space.md }}>{actions}</View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tagRow: { flexDirection: 'row' },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  card: {},
  row: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: size.thumbSm, height: size.thumbSm, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed' },
  plate: { width: size.plateSm, height: size.plateSm, alignItems: 'center', justifyContent: 'center' },
});
