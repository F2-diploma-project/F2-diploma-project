import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Toast } from '../../components/ui';
import type { VenueOrder } from '../../data/orders';
import { loadNotificationPrefs, type NotificationPrefs } from '../../data/settings';
import { useTheme } from '../../theme';
import type { FreshOrders } from './OrdersProvider';
import { playNewOrderSound } from './orderSound';

/** Скільки висить картка (як «Лот опубліковано»). */
/** Як сповіщення «Лоти» (П12, WCAG 2.2.1): сповіщення з дією не зникає, поки його встигають прочитати. */
export const TOAST_MS = 10_000;

/** Потік видачі: тут список і так оновлюється сам, картка й звук лише заважали б. */
export function inPickupFlow(pathname: string): boolean {
  return /^\/(pickup|redeem|orders)(\/|$)/.test(pathname);
}

export function toastText(orders: VenueOrder[]): string {
  if (orders.length === 1) return `Нове замовлення · ${orders[0].lot_name} × ${orders[0].quantity}`;
  return `Нових замовлень: ${orders.length}`;
}

interface Props {
  fresh: FreshOrders | null;
  pathname: string;
  /** Відступ знизу — над навігацією (і кнопкою камери адміністратора). */
  bottom: number;
  /** Одне замовлення — його деталі; кілька — «Видача». */
  onOpen: (orderId: string | null) => void;
  onDone: () => void;
  loadPrefs?: () => Promise<NotificationPrefs>;
  play?: () => void;
}

/**
 * Картка «Нове замовлення» (макет «29 Нове замовлення · сповіщення»): світла, з мʼякою тінню й іконкою в плашці,
 * над нижньою навігацією, зі звуковим сигналом. Перемикач «Нові замовлення» вимикає і картку, і звук (рішення Марії,
 * 2026-12-15); налаштування читається перед кожним показом, тож вимкнення діє одразу.
 */
export function NewOrderToast({ fresh, pathname, bottom, onOpen, onDone, loadPrefs = loadNotificationPrefs, play = playNewOrderSound }: Props) {
  const t = useTheme();
  const [shown, setShown] = useState<FreshOrders | null>(null);
  const flow = inPickupFlow(pathname);

  useEffect(() => {
    if (!fresh) return;
    let alive = true;
    if (flow) {
      onDone();
      return;
    }
    loadPrefs().then((prefs) => {
      if (!alive) return;
      if (!prefs.orders) {
        onDone();
        return;
      }
      setShown(fresh);
      play();
    });
    return () => {
      alive = false;
    };
    // Реагуємо лише на нову пачку (seq); перехід на іншу сторінку не показує стару пачку повторно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh?.seq]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => {
      setShown(null);
      onDone();
    }, TOAST_MS);
    return () => clearTimeout(timer);
  }, [shown, onDone]);

  // Користувач сам перейшов до видачі — картку ховаємо (таймер усе одно прибере її стан).
  if (!shown || flow) return null;
  const open = () => {
    setShown(null);
    onDone();
    onOpen(shown.orders.length === 1 ? shown.orders[0].order_id : null);
  };
  return (
    <View testID="new-order-toast" pointerEvents="box-none" style={[styles.footer, { bottom, paddingHorizontal: t.space.lg }]}>
      <Toast icon="shopping_bag" text={toastText(shown.orders)} actionLabel="Відкрити" onAction={open} />
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { position: 'absolute', left: 0, right: 0 },
});
