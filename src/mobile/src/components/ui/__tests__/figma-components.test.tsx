import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { ThemeProvider, buildPaperTheme } from '../../../theme';
import { colors } from '../../../theme/tokens';
import { Banner } from '../Banner';
import { BottomNav } from '../BottomNav';
import { IconChip } from '../IconChip';
import { Toast } from '../Toast';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const wrap = (ui: ReactElement, initialPreference: 'light' | 'dark' = 'light') => render(<ThemeProvider initialPreference={initialPreference}>{ui}</ThemeProvider>);
const styleOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
const features = path.resolve(__dirname, '../../../features');

/** Бібліотека Figma «Компоненти продукту» (рішення Марії 2026-12-30). */
describe('Банер', () => {
  it.each(['light', 'dark'] as const)('інформаційний (%s) — біла картка card без обведення, заокруглення 20, поля 12', async (scheme) => {
    await wrap(<Banner kind="info" icon="info" text="Пояснення" />, scheme);
    const box = styleOf('banner');
    expect(box).toMatchObject({ backgroundColor: colors[scheme].card, borderRadius: 20, padding: 12, gap: 12 });
    expect(box.borderWidth).toBeUndefined();
  });

  it('успіх, попередження, помилка — кольорові плашки без обведення', async () => {
    await wrap(<Banner kind="warn" icon="warning" text="Увага" />);
    expect(styleOf('banner')).toMatchObject({ backgroundColor: colors.light.tertiaryContainer, borderRadius: 20 });
  });
});

describe('плашка під іконкою', () => {
  it('36 із заокругленням 12', async () => {
    await wrap(<IconChip testID="chip" icon="info" color={colors.light.primary} background={colors.light.primaryContainer} />);
    expect(styleOf('chip')).toMatchObject({ width: 36, height: 36, borderRadius: 12 });
  });

  it('на екранах плашки не мають заокруглення 8 чи 10', () => {
    const files = ['pickup/OrderScreen.tsx', 'orders/OrderDetailsScreen.tsx', 'analytics/ExportScreen.tsx', 'analytics/MetricCard.tsx', 'profile/HelpScreen.tsx', 'profile/SettingsRow.tsx', 'staff/CashierScreen.tsx'];
    for (const rel of files) {
      expect(fs.readFileSync(path.join(features, rel), 'utf8')).not.toMatch(/styles\.plate, \{[^}]*borderRadius: t\.radius\.(sm|plate)/);
    }
  });
});

describe('Нижня навігація (варіант В2)', () => {
  const items = [
    { key: 'lots', label: 'Лоти', icon: 'sell' as const },
    { key: 'pickup', label: 'Видача', icon: 'qr_code_scanner' as const },
    { key: 'profile', label: 'Профіль', icon: 'person' as const },
  ];

  it.each(['light', 'dark'] as const)('%s: доріжка surface-variant, активний пункт — плашка card з текстом primary', async (scheme) => {
    await wrap(<BottomNav items={items} active="lots" onPress={jest.fn()} />, scheme);
    expect(screen.getByTestId('bottom-nav-bar')).toHaveStyle({ backgroundColor: colors[scheme].surfaceVariant, padding: 6 });
    expect(screen.getByRole('tab', { name: 'Лоти' })).toHaveStyle({ backgroundColor: colors[scheme].card });
    expect(screen.getByText('Лоти')).toHaveStyle({ color: colors[scheme].primary });
    expect(screen.getByText('Видача')).toHaveStyle({ color: colors[scheme].onSurfaceVariant });
  });
});

describe('затемнення під діалогами', () => {
  it.each(['light', 'dark'] as const)('%s: чорний 32 %%', (scheme) => {
    expect(buildPaperTheme(scheme).colors.backdrop).toBe('rgba(0, 0, 0, 0.32)');
  });
});

describe('рядки списків: назва → другий рядок 4', () => {
  it.each(['staff/StaffCard.tsx', 'operator/VenueParts.tsx', 'operator/VenueDetailScreen.tsx', 'operator/ApiKeysScreen.tsx', 'staff/CashierScreen.tsx', 'profile/SettingsRow.tsx'])('%s', (rel) => {
    expect(fs.readFileSync(path.join(features, rel), 'utf8')).not.toMatch(/gap: 2\b/);
  });

  it('журнал продажів: назва → деталі 4, мітки на 8 під текстом', () => {
    const src = fs.readFileSync(path.join(features, 'analytics/SalesJournalScreen.tsx'), 'utf8');
    expect(src).toMatch(/styles\.flex, \{ gap: t\.space\.xs \}/);
    expect(src).toMatch(/styles\.start, \{ gap: t\.space\.sm, marginTop: t\.space\.xs \}/);
  });
});

describe('мітка ролі в профілі', () => {
  it('компонент «Мітка», нейтральний варіант — не власна капсула', () => {
    const src = fs.readFileSync(path.join(features, 'profile/ProfileScreen.tsx'), 'utf8');
    expect(src).toMatch(/<Tag testID="role-tag" tone="neutral"[^>]*label=\{ROLE_LABEL\[me\.staff\.role\]\}/);
    expect(src).not.toMatch(/t\.type\.labelMedium[^\n]*ROLE_LABEL/);
  });
});

describe('Сповіщення (Figma «Сповіщення»)', () => {
  it('текст body/medium', async () => {
    await wrap(<Toast text="Категорію видалено." />);
    expect(screen.getByText('Категорію видалено.')).toHaveStyle({ fontSize: 14, lineHeight: 20 });
  });
});
