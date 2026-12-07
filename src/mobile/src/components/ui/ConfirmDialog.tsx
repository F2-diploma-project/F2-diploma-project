import { StyleSheet, Text, View } from 'react-native';
import { Button, Dialog, Portal } from 'react-native-paper';
import { useTheme } from '../../theme';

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
  const button = { borderRadius: t.radius.full, borderWidth: 1 };
  const content = { height: t.size.touchMin };
  return (
    <Portal>
      <Dialog testID={testID} visible={visible} onDismiss={onCancel} style={{ backgroundColor: c.surface, borderRadius: t.radius.xl }}>
        <Dialog.Title style={[t.type.headlineSmall, { color: c.onSurface }]}>{title}</Dialog.Title>
        <Dialog.Content>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{text}</Text>
        </Dialog.Content>
        <View testID="confirm-dialog-actions" style={[styles.actions, { paddingHorizontal: t.space.xl, paddingBottom: t.space.xl, gap: t.space.sm }]}>
          <Button
            mode="outlined"
            onPress={onConfirm}
            testID="confirm-dialog-confirm"
            accessibilityLabel={confirmLabel}
            textColor={destructive ? c.error : c.primary}
            style={[button, { borderColor: destructive ? c.error : c.outline }]}
            contentStyle={content}
            labelStyle={t.type.labelLarge}
          >
            {confirmLabel}
          </Button>
          <Button mode="outlined" testID="confirm-dialog-cancel" onPress={onCancel} accessibilityLabel={cancelLabel} textColor={c.primary} style={[button, { borderColor: c.outline }]} contentStyle={content} labelStyle={t.type.labelLarge}>
            {cancelLabel}
          </Button>
        </View>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'column', alignItems: 'stretch' },
});
