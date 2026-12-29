import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { AppButton, Tag } from '../../components/ui';
import { receiptTag, type OrderReceipt, type ReceiptState } from '../../data/orders';
import { useTheme } from '../../theme';

/** Мітка чека й фіскальний номер одного чека (продажу чи повернення). */
function ReceiptLine({ receipt, kind }: { receipt: ReceiptState; kind: 'sale' | 'refund' }) {
  const t = useTheme();
  const c = t.colors;
  const tag = receiptTag(receipt, kind);
  const open = () => {
    if (!receipt.receipt_url) return;
    // Немає браузера чи посилання не відкрилось — екран лишається як був.
    Linking.openURL(receipt.receipt_url).catch(() => undefined);
  };
  return (
    <View style={{ gap: t.space.sm }}>
      <View style={styles.start}>
        <Tag icon={tag.icon} label={tag.label} tone={tag.tone} />
      </View>
      {receipt.fiscal_number ? (
        <View style={[styles.row, { gap: t.space.md }]}>
          <Text style={[t.type.bodyMedium, styles.flex, { color: c.onSurfaceVariant }]}>Фіскальний номер</Text>
          <Text style={[t.type.bodyMedium, { color: c.onSurface }]}>{receipt.fiscal_number}</Text>
        </View>
      ) : null}
      {receipt.receipt_url ? <AppButton variant="text" icon="receipt_long" label="Відкрити чек" onPress={open} /> : null}
    </View>
  );
}

/**
 * Фіскальний чек замовлення для адміністратора (PRD 6, UC-5, UC-6): стан, фіскальний номер, «Відкрити чек»; чек, який
 * не видано, — «Спробувати ще раз». Складено з наявних компонентів (Tag, AppButton, текст).
 */
export function FiscalReceiptBlock({ receipt, onRetry }: { receipt: OrderReceipt; onRetry: () => Promise<OrderReceipt> }) {
  const t = useTheme();
  const c = t.colors;
  const [current, setCurrent] = useState(receipt);
  const [busy, setBusy] = useState(false);
  const failed = current.status === 'failed' || current.refund?.status === 'failed';

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setCurrent(await onRetry());
    } catch {
      // Повтор не вдався — мітка «не видано» лишається, можна натиснути ще раз.
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="fiscal-receipt" style={{ backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }}>
      <ReceiptLine receipt={current} kind="sale" />
      {current.refund ? <ReceiptLine receipt={current.refund} kind="refund" /> : null}
      {failed ? <AppButton variant="tonal" icon="refresh" label="Спробувати ще раз" onPress={() => void retry()} loading={busy} disabled={busy} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  start: { flexDirection: 'row' },
});
