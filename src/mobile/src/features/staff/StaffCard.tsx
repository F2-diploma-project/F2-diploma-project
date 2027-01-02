import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '../../components/icons/Icon';
import { Tag } from '../../components/ui/Tag';
import { initials } from '../../data/profile';
import { isAnonymized, type Staff } from '../../data/staff';
import { opacity, useTheme } from '../../theme';

type Status = 'active' | 'off' | 'anonymized';

export const statusOf = (s: Staff): Status => (isAnonymized(s) ? 'anonymized' : s.is_active ? 'active' : 'off');
export const STATUS_LABEL: Record<Status, string> = { active: 'Активний', off: 'Вимкнений', anonymized: 'Знеособлений' };
const STATUS_ICON: Record<Status, IconName> = { active: 'check_circle', off: 'person_off', anonymized: 'person_off' };

/** Позначка стану: колір + іконка + текст (колір не єдиний носій стану). */
export function StatusPill({ status }: { status: Status }) {
  return <Tag testID={`staff-status-${status}`} icon={STATUS_ICON[status]} label={STATUS_LABEL[status]} tone={status === 'active' ? 'info' : 'neutral'} />;
}

/** Кружок з ініціалами; у знеособленого — іконка замість ініціалів. */
export function Avatar({ staff, size = 48 }: { staff: Staff; size?: number }) {
  const t = useTheme();
  const c = t.colors;
  const on = staff.is_active;
  return (
    <View aria-hidden style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: on ? c.primaryContainer : c.surfaceVariant }]}>
      {isAnonymized(staff) ? (
        <Icon name="person_off" color={c.onSurfaceVariant} size={t.size.icon} />
      ) : (
        <Text style={[t.type.titleMedium, { color: on ? c.onPrimaryContainer : c.onSurfaceVariant }]}>{initials(staff.display_name)}</Text>
      )}
    </View>
  );
}

/**
 * Картка касира (Figma «14 Персонал»): ініціали, імʼя, стан (логін — лише на екрані касира, рішення Марії), шеврон (картка відкривається) і праворуч перемикач.
 * Плашка з ініціалами — по центру висоти тексту.
 */
export function StaffCard({ staff, onPress, trailing }: { staff: Staff; onPress?: () => void; trailing?: ReactNode }) {
  const t = useTheme();
  const c = t.colors;
  const status = statusOf(staff);
  const label = `${staff.display_name}, ${STATUS_LABEL[status]}`;
  return (
    <View testID="staff-card" style={[styles.card, { backgroundColor: c.card, borderRadius: t.radius.card, padding: t.space.md, gap: t.space.md }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.main, { gap: t.space.md, opacity: pressed ? opacity.pressed : 1 }]}>
        <Avatar staff={staff} />
        <View style={[styles.text, { gap: t.space.xs }]}>
          <Text style={[t.type.titleMedium, { color: c.onSurface }]}>{staff.display_name}</Text>
          <View style={{ marginTop: t.space.xs }}>
            <StatusPill status={status} />
          </View>
        </View>
        {onPress ? <Icon name="chevron_right" color={c.onSurfaceVariant} /> : null}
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
});
