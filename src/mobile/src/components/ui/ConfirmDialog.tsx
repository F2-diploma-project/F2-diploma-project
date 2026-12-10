import { StyleSheet, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';
import { useTheme } from '../../theme';
import { AppButton } from './AppButton';

/**
 * Вікно підтвердження (рішення Марії, 2026-12-07): обидві кнопки з обведенням, на всю ширину, одна під одною.
 * Головна дія зверху; руйнівна — червоне обведення й текст.
 */
export function ConfirmDialog({ visible, title, text, confirmLabel, cancelLabel = 'Скасувати', destructive, onConfirm, onCancel, testID }: {
  visible: boolean;
  title: string;
  text: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
}) {
  const t = useTheme();
  const c = t.colors;
  return (
    <Portal>
      <Dialog testID={testID} visible={visible} onDismiss={onCancel} style={{ backgroundColor: c.surface, borderRadius: t.radius.xl }}>
        <Dialog.Title style={[t.type.headlineSmall, { color: c.onSurface }]}>{title}</Dialog.Title>
        <Dialog.Content>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{text}</Text>
        </Dialog.Content>
        <View testID="confirm-dialog-actions" style={[styles.actions, { paddingHorizontal: t.space.xl, paddingBottom: t.space.xl, gap: t.space.sm }]}>
          <AppButton variant="outlined" size="medium" testID="confirm-dialog-confirm" label={confirmLabel} onPress={onConfirm} color={destructive ? c.error : undefined} />
          <AppButton variant="outlined" size="medium" testID="confirm-dialog-cancel" label={cancelLabel} onPress={onCancel} />
        </View>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'column', alignItems: 'stretch' },
});
