import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '../../components/icons/Icon';
import { initials } from '../../data/profile';
import { isAnonymized, type Staff } from '../../data/staff';
import { useTheme } from '../../theme';

type Status = 'active' | 'off' | 'anonymized';

export const statusOf = (s: Staff): Status => (isAnonymized(s) ? 'anonymized' : s.is_active ? 'active' : 'off');
export const STATUS_LABEL: Record<Status, string> = { active: 'Активний', off: 'Вимкнений', anonymized: 'Знеособлений' };
const STATUS_ICON: Record<Status, IconName> = { active: 'check_circle', off: 'block', anonymized: 'person_off' };

/** Позначка стану: колір + іконка + текст (колір не єдиний носій стану). */
export function StatusPill({ status }: { status: Status }) {
  const t = useTheme();
  const c = t.colors;
  const on = status === 'active';
  return (
    <View style={[styles.pill, { backgroundColor: on ? c.primaryContainer : c.surfaceVariant, borderRadius: t.radius.full }]}>
      <Icon name={STATUS_ICON[status]} color={on ? c.onPrimaryContainer : c.onSurfaceVariant} size={14} />
      <Text style={[t.type.labelSmall, { color: on ? c.onPrimaryContainer : c.onSurfaceVariant }]}>{STATUS_LABEL[status]}</Text>
    </View>
  );
}

/** Кружок з ініціалами; у знеособленого — іконка замість ініціалів. */
export function Avatar({ staff, size = 48 }: { staff: Staff; size?: number }) {
  const t = useTheme();
  const c = t.colors;
  const on = staff.is_active;
  return (
    <View aria-hidden style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: on ? c.primaryContainer : c.surfaceVariant }]}>
      {isAnonymized(staff) ? (
        <Icon name="person_off" color={c.onSurfaceVariant} size={22} />
      ) : (
        <Text style={[t.type.titleMedium, { color: on ? c.onPrimaryContainer : c.onSurfaceVariant }]}>{initials(staff.display_name)}</Text>
      )}
    </View>
  );
}

/**
 * Картка касира (Figma «14 Персонал»): ініціали, ім'я, логін, стан і праворуч перемикач.
 * Плашка з ініціалами — по центру висоти тексту.
 */
export function StaffCard({ staff, onPress, trailing }: { staff: Staff; onPress?: () => void; trailing?: ReactNode }) {
  const t = useTheme();
  const c = t.colors;
  const status = statusOf(staff);
  const anonymized = status === 'anonymized';
  const label = [staff.display_name, anonymized ? null : staff.login, STATUS_LABEL[status]].filter(Boolean).join(', ');
  return (
    <View testID="staff-card" style={[styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.lg, gap: t.space.md }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.main, { gap: t.space.md, opacity: pressed ? 0.7 : 1 }]}>
        <Avatar staff={staff} />
        <View style={[styles.text, { gap: 2 }]}>
          <Text style={[t.type.titleMedium, { color: c.onSurface }]} numberOfLines={1}>{staff.display_name}</Text>
          {anonymized ? null : <Text style={[t.type.bodySmall, { color: c.onSurfaceVariant }]} numberOfLines={1}>{staff.login}</Text>}
          <View style={{ marginTop: t.space.xs }}>
            <StatusPill status={status} />
          </View>
        </View>
      </Pressable>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center' },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1, alignItems: 'flex-start' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2, paddingLeft: 6, paddingRight: 8 },
});
