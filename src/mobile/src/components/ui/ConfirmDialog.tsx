import { StyleSheet, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';
import { AppButton } from './AppButton';

/**
 * Вікно підтвердження (рішення Марії, 2026-12-18, Figma «Діалоги · порівняння»): біла картка, заокруглення 28,
 * відступи 24; по центру плашка іконки 48 (небезпечна дія — `error-container`, звичайна — `primary-container`),
 * заголовок title/large і текст body/medium по центру. `emphasis` — частина тексту (імʼя, назва закладу, кількість),
 * виділена title/small кольором `on-surface`. Дії на всю ширину одна під одною: головна — заповнена
 * (небезпечна — червона), «Скасувати» — з обведенням; обидві 48.
 */
export function ConfirmDialog({ visible, title, text, emphasis, icon, confirmLabel, cancelLabel = 'Скасувати', destructive, onConfirm, onCancel, testID }: {
  visible: boolean;
  title: string;
  text: string;
  emphasis?: string;
  icon?: IconName;
  confirmLabel: string;
  /** `null` — вікно-пояснення з однією дією (напр. «Категорію не можна видалити» → «Зрозуміло»). */
  cancelLabel?: string | null;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
}) {
  const t = useTheme();
  const c = t.colors;
  const at = emphasis ? text.indexOf(emphasis) : -1;
  const body = emphasis && at >= 0
    ? [text.slice(0, at), <Text key="emphasis" style={[t.type.titleSmall, { color: c.onSurface }]}>{emphasis}</Text>, text.slice(at + emphasis.length)]
    : text;
  return (
    <Portal>
      <Dialog testID={testID} visible={visible} onDismiss={onCancel} style={{ backgroundColor: c.card, borderRadius: t.radius.xl }}>
        <View testID="confirm-dialog-card" style={[styles.card, { backgroundColor: c.card, borderRadius: t.radius.xl, padding: t.space.xl, gap: t.space.lg }, styles.flush]}>
          <View
            testID="confirm-dialog-icon"
            style={[styles.plate, { width: t.size.plateXl, height: t.size.plateXl, borderRadius: t.radius.md, backgroundColor: destructive ? c.errorContainer : c.primaryContainer }]}
          >
            <Icon name={icon ?? 'warning'} color={destructive ? c.error : c.primary} size={t.size.icon} />
          </View>
          <View testID="confirm-dialog-texts" style={[styles.stretch, { gap: t.space.sm }]}>
            <Text accessibilityRole="header" style={[t.type.titleLarge, styles.center, { color: c.onSurface }]}>{title}</Text>
            <Text style={[t.type.bodyMedium, styles.center, { color: c.onSurfaceVariant }]}>{body}</Text>
          </View>
          <View testID="confirm-dialog-actions" style={[styles.actions, { gap: t.space.sm, paddingTop: t.space.sm }]}>
            <AppButton variant="filled" size="medium" danger={destructive} testID="confirm-dialog-confirm" label={confirmLabel} onPress={onConfirm} />
            {cancelLabel === null ? null : <AppButton variant="outlined" size="medium" testID="confirm-dialog-cancel" label={cancelLabel} onPress={onCancel} />}
          </View>
        </View>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: 'center' },
  // Paper Dialog (MD3) додає першій дитині marginTop 24 — без цього зверху виходило 48 замість 24.
  flush: { marginTop: 0 },
  plate: { alignItems: 'center', justifyContent: 'center' },
  stretch: { alignSelf: 'stretch' },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', flexDirection: 'column', alignItems: 'stretch' },
});
