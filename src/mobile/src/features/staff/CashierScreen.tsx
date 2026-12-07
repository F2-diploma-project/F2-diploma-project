import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Dialog, Portal } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../../components/icons/Icon';
import { Banner, TopBar } from '../../components/ui';
import { isAnonymized, type Staff, type StaffService } from '../../data/staff';
import { useTheme } from '../../theme';
import { Avatar, statusOf, StatusPill } from './StaffCard';

const since = (iso: string) => new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Касир (відкривається з «Персоналу»): дані облікового запису й знеособлення на прохання працівника
 * (`POST /v1/venue/staff/{staffId}/anonymize`). Рішення Марії: ім'я стає «Знеособлений працівник».
 */
export function CashierScreen({ service, staffId, onBack, onAnonymized }: { service: StaffService; staffId: string; onBack: () => void; onAnonymized: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const [staff, setStaff] = useState<Staff | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    // У API немає окремого GET для працівника — беремо з переліку.
    service.list().then(
      (all) => {
        if (!alive) return;
        const found = all.find((s) => s.id === staffId);
        if (found) setStaff(found);
        else setProblem('Касира не знайдено. Поверніться до списку.');
      },
      () => alive && setProblem('Не вдалося завантажити дані касира. Перевірте звʼязок.'),
    );
    return () => {
      alive = false;
    };
  }, [service, staffId]);

  const anonymize = async () => {
    setConfirm(false);
    setBusy(true);
    setProblem(null);
    try {
      await service.anonymize(staffId);
      onAnonymized();
    } catch {
      setProblem('Не вдалося знеособити. Перевірте звʼязок і спробуйте ще раз.');
      setBusy(false);
    }
  };

  const card = { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.lg };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.screen }]}>
      <TopBar title="Касир" onBack={onBack} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.xl, gap: t.space.md }}>
        {problem ? <Banner kind="error" icon="error" text={problem} /> : null}
        {!staff ? (
          problem ? null : <ActivityIndicator color={c.primary} style={{ marginTop: t.space.xl }} />
        ) : (
          <>
            <View style={[card, styles.row, { gap: t.space.lg }]}>
              <Avatar staff={staff} size={56} />
              <View style={[styles.flex, styles.start, { gap: 2 }]}>
                <Text style={[t.type.titleLarge, { color: c.onSurface }]}>{staff.display_name}</Text>
                {isAnonymized(staff) ? null : <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>{staff.login}</Text>}
                <View style={{ marginTop: t.space.xs }}>
                  <StatusPill status={statusOf(staff)} />
                </View>
              </View>
            </View>
            <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant, paddingHorizontal: t.space.xs }]}>У команді з {since(staff.created_at)}</Text>
            {isAnonymized(staff) ? (
              <Banner kind="info" icon="person_off" text="Дані працівника знеособлено. Записи про видачі збережено без імені." />
            ) : (
              <View style={[card, { gap: t.space.md }]}>
                <View style={[styles.row, { gap: t.space.md }]}>
                  <View style={[styles.plate, { backgroundColor: c.errorContainer, borderRadius: t.radius.md - 2 }]}>
                    <Icon name="person_off" color={c.error} size={20} />
                  </View>
                  <Text style={[t.type.titleMedium, styles.flex, { color: c.onSurface }]}>Знеособити дані</Text>
                </View>
                <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>
                  Ім’я й логін буде стерто назавжди, а обліковий запис — вимкнено. Записи про видачі залишаться, але без імені. Робіть це лише на прохання працівника.
                </Text>
                <Button mode="outlined" textColor={c.error} onPress={() => setConfirm(true)} loading={busy} disabled={busy} accessibilityLabel="Знеособити" style={{ borderRadius: t.radius.full, borderColor: c.error }} contentStyle={{ height: t.size.touchMin }} labelStyle={t.type.labelLarge}>
                  Знеособити
                </Button>
              </View>
            )}
          </>
        )}
      </ScrollView>
      <Portal>
        <Dialog testID="anonymize-dialog" visible={confirm} onDismiss={() => setConfirm(false)} style={{ backgroundColor: c.surface, borderRadius: t.radius.xl }}>
          <Dialog.Title style={[t.type.headlineSmall, { color: c.onSurface }]}>Знеособити касира?</Dialog.Title>
          <Dialog.Content>
            <Text style={[t.type.bodyMedium, { color: c.onSurfaceVariant }]}>
              {staff ? `${staff.display_name} стане «Знеособлений працівник», логін і пароль буде стерто. Скасувати це не можна.` : ''}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setConfirm(false)} accessibilityLabel="Скасувати" labelStyle={t.type.labelLarge}>Скасувати</Button>
            <Button onPress={anonymize} textColor={c.error} accessibilityLabel="Знеособити" labelStyle={t.type.labelLarge}>Знеособити</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  start: { alignItems: 'flex-start' },
  plate: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
