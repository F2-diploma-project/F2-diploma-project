import { Text } from 'react-native';
import { Button, Dialog, Portal } from 'react-native-paper';
import { useTheme } from '../../theme';

/** Вікно підтвердження (Paper Dialog з токенів теми): «Лишитись» — безпечна дія, «Вийти» — підтвердження. */
export function ConfirmDialog({ visible, title, text, confirmLabel, cancelLabel, onConfirm, onCancel }: {
  visible: boolean;
  title: string;
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  const c = t.colors;
  return (
    <Portal>
      <Dialog visible={visible} onDismiss={onCancel} style={{ backgroundColor: c.card, borderRadius: t.radius.xl }}>
        <Dialog.Title style={[t.type.headlineSmall, { color: c.onSurface }]}>{title}</Dialog.Title>
        <Dialog.Content>
          <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{text}</Text>
        </Dialog.Content>
        <Dialog.Actions style={{ gap: t.space.sm }}>
          <Button onPress={onCancel} accessibilityLabel={cancelLabel} contentStyle={{ minHeight: t.size.touchMin }} labelStyle={t.type.labelLarge}>
            {cancelLabel}
          </Button>
          <Button onPress={onConfirm} accessibilityLabel={confirmLabel} textColor={c.error} contentStyle={{ minHeight: t.size.touchMin }} labelStyle={t.type.labelLarge}>
            {confirmLabel}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}
