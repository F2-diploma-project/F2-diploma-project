import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ThemeProvider } from '../../../theme';
import { BottomActions } from '../BottomActions';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const features = path.resolve(__dirname, '../../../features');
const source = (rel: string) => fs.readFileSync(path.join(features, rel), 'utf8');

/** Відступи на всіх екранах (рішення Марії 2026-12-18): головна кнопка внизу — 16 від країв і 24 від низу. */
describe('головна кнопка внизу', () => {
  it('BottomActions: 16 зверху й з боків, 24 знизу, 12 між кнопками', async () => {
    await render(<ThemeProvider><BottomActions><Text>Зберегти</Text></BottomActions></ThemeProvider>);
    expect(screen.getByTestId('bottom-actions')).toHaveStyle({ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 12 });
  });

  it.each([
    'snap/DraftLotScreen.tsx', 'snap/ResultsScreen.tsx', 'snap/RecognizeScreen.tsx', 'lots/SurpriseWizardScreen.tsx',
    'menu/MenuItemScreen.tsx', 'pickup/OrderScreen.tsx', 'pickup/CodeEntryScreen.tsx', 'staff/NewCashierScreen.tsx',
    'fiscal/FiscalScreen.tsx', 'profile/PricingSettingsScreen.tsx', 'profile/ClosingDiscountScreen.tsx',
    'operator/NewVenueScreen.tsx', 'operator/EditVenueScreen.tsx', 'operator/AdminPasswordScreen.tsx',
    'operator/NewApiKeyScreen.tsx', 'operator/network/NewNetworkScreen.tsx', 'orders/OrderDetailsScreen.tsx',
  ])('%s ставить головну дію в BottomActions', (rel) => {
    expect(source(rel)).toMatch(/<BottomActions[\s>]/);
  });
});

/** Одна роль — один стиль (2026-12-29) і мініатюри 56–64 з заокругленням 14 (2026-11-15). */
describe('ролі тексту й мініатюри замовлень', () => {
  it('другорядний рядок лота й «× N» у замовленні — body/medium, перемикач «Видавати чеки» — title/medium', () => {
    expect(fs.readFileSync(path.resolve(__dirname, '../LotCard.tsx'), 'utf8')).toMatch(/t\.type\.bodyMedium, \{ color: c\.onSurfaceVariant \}\]\}>\{subtitle\}/);
    expect(source('orders/OrderDetailsScreen.tsx')).toMatch(/t\.type\.bodyMedium[^\n]*>× \{order\.quantity\}/);
    expect(source('fiscal/FiscalScreen.tsx')).toMatch(/t\.type\.titleMedium[^\n]*>Видавати чеки</);
  });

  it.each(['pickup/OrderScreen.tsx', 'orders/OrderDetailsScreen.tsx'])('%s: мініатюра 56 із заокругленням 14', (rel) => {
    const src = source(rel);
    expect(src).not.toMatch(/size\.thumbSm/);
    expect(src).toMatch(/styles\.thumb, \{ borderRadius: t\.radius\.thumb/);
  });

  it('фіскальний екран показує один банер: помилка замінює пояснення', () => {
    expect(source('fiscal/FiscalScreen.tsx')).toMatch(/\{error \?\? stateError \? <Banner kind="error"[^\n]*\/> : <Banner kind="info"/);
  });
});

/** Однакові елементи — однаково на всіх екранах (рішення Марії 2026-12-15, 2026-12-18). */
describe('однакові елементи', () => {
  it.each(['profile/SettingsRow.tsx', 'snap/DraftLotScreen.tsx', 'staff/StaffCard.tsx', 'operator/VenueParts.tsx'])('%s: натискання — токен opacity.pressed', (rel) => {
    expect(source(rel)).not.toMatch(/pressed \? 0\.\d+/);
  });

  it('кнопка камери: натискання — токен opacity.pressed', () => {
    expect(fs.readFileSync(path.resolve(__dirname, '../CameraFab.tsx'), 'utf8')).not.toMatch(/pressed \? 0\.\d+/);
  });

  it('поля-списки («Категорія», «Часовий пояс») мають однакову стрілку', () => {
    expect(source('menu/MenuItemScreen.tsx')).toMatch(/label="Категорія"[^\n]*trailingIcon="arrow_drop_down"/);
    expect(source('operator/PlaceFields.tsx')).toMatch(/trailingIcon="arrow_drop_down"/);
  });

  it('«Спробувати ще раз» у журналі продажів — кнопка дизайн-системи, а не текст із onPress', () => {
    const src = source('analytics/SalesJournalScreen.tsx');
    expect(src).not.toMatch(/<Text accessibilityRole="button"/);
    expect(src).toMatch(/<AppButton[^\n]*label="Спробувати ще раз"/);
  });

  it('ряд карток показників — проміжок 12, як на «Аналітиці» і звітах', () => {
    expect(source('profile/ProfileScreen.tsx')).toMatch(/testID="metrics-row" style=\{\[styles\.metrics, \{ gap: t\.space\.md \}\]\}/);
  });
});
