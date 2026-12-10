import { StyleSheet, Text, View } from 'react-native';
import { IconButton, TextInput } from 'react-native-paper';
import { size, useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';

export interface HeaderSearch {
  value: string;
  onChangeText: (text: string) => void;
  /** Підпис поля й лупи (доступна назва). */
  label: string;
  onClose: () => void;
}

/**
 * Шапка екрана зі списком: заголовок і кругла тональна кнопка в одному рядку.
 * Коли передано `search`, замість заголовка — поле пошуку, а праворуч кругла «Закрити пошук».
 */
export function ScreenHeader({ title, action, search }: { title: string; action?: { icon: IconName; label: string; onPress: () => void }; search?: HeaderSearch }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <View style={[styles.row, { paddingHorizontal: t.space.lg, paddingTop: 20, paddingBottom: t.space.lg, gap: t.space.sm }]}>
      {search ? (
        <>
          <TextInput
            mode="outlined"
            autoFocus
            dense
            placeholder={search.label}
            accessibilityLabel={search.label}
            value={search.value}
            onChangeText={search.onChangeText}
            returnKeyType="search"
            autoCorrect={false}
            style={[styles.field, { backgroundColor: c.card }]}
            outlineStyle={{ borderRadius: t.radius.full }}
            left={<TextInput.Icon accessibilityLabel="" icon={({ color }) => <Icon name="search" color={color} />} />}
          />
          <IconButton
            mode="contained-tonal"
            size={t.size.icon}
            accessibilityLabel="Закрити пошук"
            onPress={search.onClose}
            icon={({ color }) => <Icon name="close" color={color} />}
            style={styles.button}
          />
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={[t.type.headlineMedium, styles.title, { color: c.onSurface }]}>{title}</Text>
          {action ? (
            <IconButton
              mode="contained-tonal"
              size={t.size.icon}
              accessibilityLabel={action.label}
              onPress={action.onPress}
              icon={({ color }) => <Icon name={action.icon} color={color} />}
              style={styles.button}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flex: 1 },
  field: { flex: 1 },
  button: { margin: 0, width: size.touchMin, height: size.touchMin },
});
