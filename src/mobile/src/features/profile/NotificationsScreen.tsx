import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton, Toggle, TopBar } from '../../components/ui';
import { DEFAULT_NOTIFICATIONS, loadNotificationPrefs, saveNotificationPrefs, type NotificationPrefs } from '../../data/settings';
import { useTheme } from '../../theme';
import { SettingsDivider, SettingsRow } from './SettingsRow';

const ROWS: { key: keyof NotificationPrefs; title: string; subtitle: string; icon: 'shopping_bag' | 'photo_camera' | 'point_of_sale'; adminOnly?: boolean }[] = [
  { key: 'orders', title: 'Нові замовлення', subtitle: 'Звук і сповіщення, коли покупець оплатив лот', icon: 'shopping_bag' },
  { key: 'drafts', title: 'Готові чернетки з фото', subtitle: 'Коли розпізнавання вітрини завершилось', icon: 'photo_camera' },
  { key: 'importErrors', title: 'Помилки імпорту з каси', subtitle: 'Коли залишки з каси не вдалося завантажити', icon: 'point_of_sale', adminOnly: true },
];

/**
 * Налаштування сповіщень. «Нові замовлення» вмикає картку й звук, поки застосунок відкритий (опитування раз на 15 с).
 * Адміністратор бачить ще помилки імпорту з каси. `onSimulateOrder` — лише режим розробки із заглушкою.
 */
export function NotificationsScreen({ onBack, admin = false, onSimulateOrder }: { onBack: () => void; admin?: boolean; onSimulateOrder?: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATIONS);

  useEffect(() => {
    let alive = true;
    loadNotificationPrefs().then((p) => alive && setPrefs(p));
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (key: keyof NotificationPrefs) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    void saveNotificationPrefs(next);
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Сповіщення" onBack={onBack} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingTop: t.space.sm, gap: t.space.md }}>
        <View style={{ backgroundColor: c.card, borderRadius: t.radius.card, paddingVertical: t.space.xs }}>
          {ROWS.filter((r) => admin || !r.adminOnly).map((r, i) => (
            <View key={r.key}>
              {i > 0 ? <SettingsDivider /> : null}
              <SettingsRow
                icon={r.icon}
                title={r.title}
                subtitle={r.subtitle}
                trailing={<Toggle value={prefs[r.key]} onValueChange={() => toggle(r.key)} accessibilityLabel={`${r.title}, ${r.subtitle}`} />}
              />
            </View>
          ))}
        </View>
        <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]}>
          Сповіщення приходять лише на цей телефон. Вимкнути їх повністю можна в налаштуваннях телефона.
        </Text>
        {__DEV__ && onSimulateOrder ? <AppButton variant="text" size="medium" label="Імітувати нове замовлення (розробка)" onPress={onSimulateOrder} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
