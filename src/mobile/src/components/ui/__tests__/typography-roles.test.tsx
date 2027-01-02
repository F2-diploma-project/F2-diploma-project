import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ThemeProvider } from '../../../theme';
import { typeScale } from '../../../theme/tokens';
import { MetricCard } from '../../../features/analytics/MetricCard';
import { MenuItemCard } from '../../../features/menu/MenuItemCard';
import { SettingsRow } from '../../../features/profile/SettingsRow';
import { EmptyRow } from '../EmptyRow';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

/** «Одна роль — один стиль» (рішення Марії 2026-12-29): розмір і висота рядка тексту за його роллю. */
const sizeOf = (text: string) => {
  const { fontSize, lineHeight } = StyleSheet.flatten(screen.getByText(text).props.style);
  return { fontSize, lineHeight };
};
const scale = (name: keyof typeof typeScale) => ({ fontSize: typeScale[name].fontSize, lineHeight: typeScale[name].lineHeight });

describe('стилі тексту за роллю', () => {
  it('назва рядка налаштувань — title/medium, підпис — body/medium (14)', async () => {
    await render(<ThemeProvider><SettingsRow icon="badge" title="Персонал" subtitle="3 касири" /></ThemeProvider>);
    expect(sizeOf('Персонал')).toEqual(scale('titleMedium'));
    expect(sizeOf('3 касири')).toEqual(scale('bodyMedium'));
  });

  it('картка показника: підпис body/medium, число headline/medium без зменшення шрифту', async () => {
    await render(<ThemeProvider><MetricCard icon="sell" label="Виручка" value="12 400 ₴" delta={null} /></ThemeProvider>);
    expect(sizeOf('Виручка')).toEqual(scale('bodyMedium'));
    expect(sizeOf('12 400 ₴')).toEqual(scale('headlineMedium'));
    expect(screen.getByText('12 400 ₴').props.adjustsFontSizeToFit).toBeFalsy();
    expect(screen.getByText('12 400 ₴').props.numberOfLines).toBeUndefined();
  });

  it('поточна ціна позиції меню — title/large', async () => {
    const item = { id: 'i1', name: 'Круасан', category_id: 'c1', base_price_minor: 9500, allergens: [], version: 1, created_at: '', updated_at: '', photo: null, source: 'manual' as const };
    await render(<ThemeProvider><MenuItemCard item={item} onPress={jest.fn()} /></ThemeProvider>);
    expect(sizeOf(screen.getByText(/95/).props.children)).toEqual(scale('titleLarge'));
  });

  it('порожній рядок — біла картка з текстом body/medium', async () => {
    await render(<ThemeProvider><EmptyRow text="Імпортів ще не було" /></ThemeProvider>);
    expect(sizeOf('Імпортів ще не було')).toEqual(scale('bodyMedium'));
    expect(screen.getByTestId('empty-row')).toHaveStyle({ padding: 12 });
  });
});
