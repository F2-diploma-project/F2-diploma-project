import type { ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { radius, size, space, useTheme } from '../../theme';
import { Icon, type IconName } from '../icons/Icon';
import { AppButton } from './AppButton';

const PHOTOS = [require('../../../assets/photos/croissant_b.jpg'), require('../../../assets/photos/coffee.jpg')];

/** Порожній стан з ілюстрацією: коло з іконкою між двома фото страв. `actions` — власні дії під текстом (проміжок 24). */
export function EmptyState({ icon, title, text, actionLabel, onAction, actions, tone = 'primary' }: { icon: IconName; title: string; text: string; actionLabel?: string; onAction?: () => void; actions?: ReactNode; tone?: 'primary' | 'error' }) {
  const t = useTheme();
  const c = t.colors;
  const circleBg = tone === 'error' ? c.errorContainer : c.primaryContainer;
  const circleFg = tone === 'error' ? c.onErrorContainer : c.onPrimaryContainer;
  return (
    <View style={[styles.wrap, { gap: t.space.md, paddingHorizontal: t.space['2xl'] }]}>
      <View style={styles.art} aria-hidden>
        <Image source={PHOTOS[0]} style={[styles.photo, styles.left, { borderColor: c.card }]} />
        <Image source={PHOTOS[1]} style={[styles.photo, styles.right, { borderColor: c.card }]} />
        <View style={[styles.circle, { backgroundColor: circleBg, borderColor: c.card }]}>
          <Icon name={icon} color={circleFg} size={t.size.iconLg} />
        </View>
      </View>
      <Text accessibilityRole="header" style={[t.type.titleLarge, styles.center, { color: c.onSurface }]}>{title}</Text>
      <Text style={[t.type.bodyMedium, styles.center, { color: c.onSurfaceVariant }]}>{text}</Text>
      {actionLabel && onAction ? (
        <AppButton variant="tonal" size="medium" icon="refresh" label={actionLabel} onPress={onAction} style={{ marginTop: t.space.xl - t.space.md }} />
      ) : null}
      {actions ? <View testID="empty-state-actions" style={[styles.actions, { marginTop: t.space.xl - t.space.md, gap: t.space.md }]}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  // Ілюстрація: два фото 64 з нахилом ±8° і коло 72 між ними.
  art: { width: 176, height: 96, marginBottom: space.sm },
  photo: { position: 'absolute', width: size.thumbLg, height: size.thumbLg, top: 18, borderWidth: 3, borderRadius: radius.emptyPhoto },
  left: { left: 0, transform: [{ rotate: '-8deg' }] },
  right: { right: 0, transform: [{ rotate: '8deg' }] },
  circle: { position: 'absolute', left: 52, top: space.md, width: size.emptyCircle, height: size.emptyCircle, borderRadius: radius.full, borderWidth: 4, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch' },
});
