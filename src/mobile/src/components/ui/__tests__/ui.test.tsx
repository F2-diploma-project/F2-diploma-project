import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../../theme';
import { colors } from '../../../theme/tokens';
import { Banner } from '../Banner';
import { BottomNav, navWidth } from '../BottomNav';
import { CameraFab } from '../CameraFab';
import { ConfirmDialog } from '../ConfirmDialog';
import { Toggle } from '../Toggle';
import { TopBar } from '../TopBar';
import { EmptyState } from '../EmptyState';
import { LotCard } from '../LotCard';
import { SegmentTabs } from '../SegmentTabs';
import { Toast } from '../Toast';
import type { StaffLot } from '../../../data/types';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);

const lot: StaffLot = {
  id: 'l1', name: 'Кіш зі шпинатом', base_price_minor: 6000, regular_price_minor: 12000, quantity: 1, unit: 'pcs',
  pickup_to: new Date(2026, 10, 15, 21, 0).toISOString(), status: 'active', is_bundle: false, photo: null, allergens: [], version: 1,
};

describe('LotCard', () => {
  it('показує назву, ціну, стару ціну й знижку', async () => {
    await wrap(<LotCard lot={{ ...lot, quantity: 3 }} />);
    expect(screen.getByText('Кіш зі шпинатом')).toBeOnTheScreen();
    expect(screen.getByText('60,00 ₴')).toBeOnTheScreen();
    expect(screen.getByText('120,00 ₴')).toBeOnTheScreen();
    expect(screen.getByText('−50 %')).toBeOnTheScreen();
    expect(screen.queryByTestId('low-stock')).toBeNull();
  });
  it('«Лишився останній» — позначка з іконкою поруч із часом видачі, час не зникає (П15)', async () => {
    await wrap(<LotCard lot={lot} />);
    expect(screen.getByTestId('low-stock')).toHaveTextContent('Лишився останній');
    expect(screen.getByText('1 шт · до 21:00')).toBeOnTheScreen();
    expect(screen.getByTestId('icon-timer', { includeHiddenElements: true })).toBeOnTheScreen();
  });
  it('мітка «Сюрприз» — лише коли її ввімкнено, з іконкою пакунка (TC-14.1, TC-14.2)', async () => {
    await wrap(<LotCard lot={{ ...lot, name: 'Сюрприз · Випічка', quantity: 5 }} showSurpriseTag />);
    expect(screen.getByTestId('surprise-tag')).toHaveTextContent('Сюрприз');
    expect(screen.getByTestId('icon-shopping_bag', { includeHiddenElements: true })).toBeOnTheScreen();
  });
  it('сюрприз показує орієнтовну вартість «~» і знижку від неї, як у макеті «Лоти · сюрприз»', async () => {
    await wrap(<LotCard lot={{ ...lot, name: 'Сюрприз · Випічка', base_price_minor: 13000, regular_price_minor: null, estimated_value_minor: 26000, is_surprise: true, quantity: 5 }} showSurpriseTag />);
    expect(screen.getByText('130,00 ₴')).toBeOnTheScreen();
    expect(screen.getByText('~260,00 ₴')).toBeOnTheScreen();
    expect(screen.getByText('−50 %')).toBeOnTheScreen();
    expect(screen.getByLabelText(/Сюрприз · Випічка, 130,00 ₴, орієнтовна вартість 260,00 ₴/)).toBeOnTheScreen();
  });
  it('без властивості мітки «Сюрприз» немає — звичайний лот і набір (TC-14.4)', async () => {
    await wrap(<LotCard lot={{ ...lot, quantity: 5 }} />);
    expect(screen.queryByTestId('surprise-tag')).toBeNull();
  });
  it('доступна назва для читача екрана', async () => {
    await wrap(<LotCard lot={lot} />);
    expect(screen.getByLabelText('Кіш зі шпинатом, 60,00 ₴ замість 120,00 ₴, 1 шт · до 21:00, Лишився останній')).toBeOnTheScreen();
  });
  it('чернетка з ціною, не нижчою за звичайну, — мітка «Перевірте ціну» (П20)', async () => {
    await wrap(<LotCard lot={{ ...lot, status: 'draft', quantity: 2, base_price_minor: 13000 }} />);
    expect(screen.getByTestId('check-price')).toHaveTextContent('Перевірте ціну');
    expect(screen.getByTestId('icon-warning', { includeHiddenElements: true })).toBeOnTheScreen();
  });
  it('дубль чернетки — мітка «Така чернетка вже є» (П9)', async () => {
    await wrap(<LotCard lot={{ ...lot, status: 'draft', quantity: 2 }} duplicate />);
    expect(screen.getByTestId('duplicate')).toHaveTextContent('Така чернетка вже є');
  });
});

describe('SegmentTabs', () => {
  it('позначає активну вкладку й перемикає', async () => {
    const onChange = jest.fn();
    const user = userEvent.setup();
    await wrap(<SegmentTabs value="a" onChange={onChange} items={[{ value: 'a', label: 'Активні · 4' }, { value: 'b', label: 'Чернетки · 2' }]} />);
    expect(screen.getByRole('tab', { name: 'Активні · 4' })).toBeSelected();
    await user.press(screen.getByRole('tab', { name: 'Чернетки · 2' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('зона натискання ≥ 48, підпис переноситься без обрізання (Д2, П17)', async () => {
    await wrap(<SegmentTabs value="a" onChange={jest.fn()} items={[{ value: 'a', label: 'Світла' }, { value: 'b', label: 'Як у системі' }]} />);
    const tab = screen.getByRole('tab', { name: 'Як у системі' });
    expect(tab).toHaveStyle({ minHeight: 44 });
    expect(tab.props.hitSlop).toEqual({ top: 4, bottom: 4, left: 0, right: 0 });
    expect(screen.getByText('Як у системі')).not.toHaveProp('numberOfLines');
  });
});

describe('navWidth (П22)', () => {
  it('не ширша за екран мінус відступи 12 з боків', () => {
    expect(navWidth(5, 375)).toBe(351);
    expect(navWidth(5, 430)).toBe(388);
    expect(navWidth(3, 375)).toBe(264);
  });
});

describe('BottomNav', () => {
  it('рендерить пункти й повідомляє про натискання', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<BottomNav active="lots" onPress={onPress} items={[{ key: 'lots', label: 'Лоти', icon: 'sell' }, { key: 'pickup', label: 'Видача', icon: 'qr_code_scanner' }]} />);
    expect(screen.getByRole('tab', { name: 'Лоти' })).toBeSelected();
    await user.press(screen.getByRole('tab', { name: 'Видача' }));
    expect(onPress).toHaveBeenCalledWith('pickup');
  });
  it('пункти не менші за 48 точок', async () => {
    await wrap(<BottomNav active="lots" onPress={jest.fn()} items={[{ key: 'lots', label: 'Лоти', icon: 'sell' }]} />);
    expect(screen.getByRole('tab', { name: 'Лоти' })).toHaveStyle({ minHeight: 48 });
  });
  it('лічильник на пункті: число в доступній назві, понад 99 — «99+», нуль не показується', async () => {
    const items = (n: number) => [{ key: 'lots', label: 'Лоти', icon: 'sell' as const }, { key: 'pickup', label: 'Видача', icon: 'qr_code_scanner' as const, badge: n, badgeLabel: 'очікують видачі' }];
    const view = await wrap(<BottomNav active="lots" onPress={jest.fn()} items={items(3)} />);
    expect(screen.getByRole('tab', { name: 'Видача, очікують видачі: 3' })).toBeOnTheScreen();
    expect(screen.getByTestId('nav-badge-pickup')).toHaveTextContent('3');
    await view.rerender(<ThemeProvider><BottomNav active="lots" onPress={jest.fn()} items={items(120)} /></ThemeProvider>);
    expect(screen.getByTestId('nav-badge-pickup')).toHaveTextContent('99+');
    await view.rerender(<ThemeProvider><BottomNav active="lots" onPress={jest.fn()} items={items(0)} /></ThemeProvider>);
    expect(screen.queryByTestId('nav-badge-pickup')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Видача' })).toBeOnTheScreen();
  });
});

describe('TopBar', () => {
  const labels = () => screen.getByTestId('top-bar').children.map((ch) => (typeof ch === 'string' ? ch : ch.props.accessibilityLabel ?? ch.props.accessibilityRole));

  it('хрестик «Закрити» — праворуч, після заголовка', async () => {
    const onClose = jest.fn();
    const user = userEvent.setup();
    await wrap(<TopBar title="Замовлення" onClose={onClose} />);
    expect(labels()).toEqual(['header', 'Закрити']);
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('стрілка «Назад» — ліворуч, перед заголовком', async () => {
    await wrap(<TopBar title="Код замовлення" onBack={jest.fn()} />);
    expect(labels()).toEqual(['Назад', 'header']);
  });
});

describe('CameraFab', () => {
  it('кругла кнопка 70 без підпису, з доступною назвою, колір primary', async () => {
    const onPress = jest.fn();
    const user = userEvent.setup();
    await wrap(<CameraFab onPress={onPress} />);
    const btn = screen.getByRole('button', { name: 'Сфотографувати вітрину' });
    expect(screen.queryByText('Сфотографувати вітрину')).toBeNull();
    expect(btn).toHaveStyle({ width: 70, height: 70, backgroundColor: colors.light.primary });
    await user.press(btn);
    expect(onPress).toHaveBeenCalled();
  });

  it('стоїть праворуч від навігації в одному ряду з проміжком 8', async () => {
    await wrap(<BottomNav active="lots" onPress={jest.fn()} items={[{ key: 'lots', label: 'Лоти', icon: 'sell' }]} accessory={<CameraFab onPress={jest.fn()} />} />);
    expect(screen.getByTestId('bottom-nav-row')).toHaveStyle({ flexDirection: 'row', gap: 8 });
    expect(screen.getByRole('button', { name: 'Сфотографувати вітрину' })).toBeOnTheScreen();
  });
});

describe('Banner, EmptyState, Toast', () => {
  it('банер інформації — біла картка', async () => {
    await wrap(<Banner kind="info" icon="photo_camera" text="Чернетки з фото вітрини." />);
    expect(screen.getByText('Чернетки з фото вітрини.')).toBeOnTheScreen();
    expect(screen.getByTestId('banner')).toHaveStyle({ backgroundColor: colors.light.card });
  });
  it('плашка банера — по центру висоти тексту, навіть у три рядки', async () => {
    await wrap(<Banner kind="warn" icon="warning" text={'Перший рядок.\nДругий рядок.\nТретій рядок.'} />);
    expect(screen.getByTestId('banner')).toHaveStyle({ alignItems: 'center' });
  });
  it('порожній стан з дією', async () => {
    const onAction = jest.fn();
    const user = userEvent.setup();
    await wrap(<EmptyState icon="cloud_off" title="Немає звʼязку" text="Спробуйте ще раз." actionLabel="Спробувати ще раз" onAction={onAction} />);
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(onAction).toHaveBeenCalled();
  });
  it('сповіщення зі скасуванням', async () => {
    const onAction = jest.fn();
    const user = userEvent.setup();
    await wrap(<Toast text="Лот опубліковано" actionLabel="Скасувати" onAction={onAction} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/Лот опубліковано/);
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(onAction).toHaveBeenCalled();
  });
});

describe('ConfirmDialog', () => {
  it('небезпечна дія: червона заповнена кнопка й червона плашка іконки', async () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    const user = userEvent.setup();
    await wrap(<ConfirmDialog visible title="Знеособити касира?" text="Скасувати це не можна." icon="person_off" confirmLabel="Знеособити" destructive onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByText('Знеособити касира?')).toBeOnTheScreen();
    expect(screen.getByTestId('confirm-dialog-icon')).toHaveStyle({ backgroundColor: colors.light.errorContainer });
    expect(screen.getByTestId('confirm-dialog-confirm-container')).toHaveStyle({ backgroundColor: colors.light.error });
    expect(screen.getByTestId('confirm-dialog-cancel-container')).toHaveStyle({ borderWidth: 1, borderColor: colors.light.outline });
    await user.press(screen.getByRole('button', { name: 'Знеособити' }));
    expect(onConfirm).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('BottomNav — відступ знизу', () => {
  it('24 від низу екрана, навіть коли в телефона є смуга «додому» (безпечна зона 34)', async () => {
    const metrics = { frame: { x: 0, y: 0, width: 402, height: 874 }, insets: { top: 62, left: 0, right: 0, bottom: 34 } };
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <BottomNav active="lots" onPress={jest.fn()} items={[{ key: 'lots', label: 'Лоти', icon: 'sell' }]} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('bottom-nav')).toHaveStyle({ bottom: 24 });
  });
});

describe('Toggle (перемикач M3, як у Figma «Сповіщення»)', () => {
  it('увімкнений: бірюзова доріжка, біла кулька з галочкою; натиск вимикає', async () => {
    const onValueChange = jest.fn();
    const user = userEvent.setup();
    await wrap(<Toggle value onValueChange={onValueChange} accessibilityLabel="Олена Коваль може входити" />);
    const sw = screen.getByRole('switch', { name: 'Олена Коваль може входити' });
    expect(sw).toBeChecked();
    expect(screen.getByTestId('toggle-track')).toHaveStyle({ width: 52, height: 32, backgroundColor: colors.light.primary });
    expect(screen.getByTestId('toggle-thumb')).toHaveStyle({ width: 24, height: 24, backgroundColor: colors.light.onPrimary });
    expect(screen.getByTestId('toggle-check')).toBeOnTheScreen();
    await user.press(sw);
    expect(onValueChange).toHaveBeenCalledWith(false);
  });

  it('вимкнений: доріжка з обведенням, мала кулька без галочки, зона натиску ≥ 48', async () => {
    await wrap(<Toggle value={false} onValueChange={jest.fn()} accessibilityLabel="Ігор" />);
    const sw = screen.getByRole('switch', { name: 'Ігор' });
    expect(sw).not.toBeChecked();
    expect(sw).toHaveStyle({ minHeight: 48, minWidth: 48 });
    expect(screen.getByTestId('toggle-track')).toHaveStyle({ backgroundColor: colors.light.surfaceVariant, borderWidth: 2, borderColor: colors.light.outline });
    expect(screen.getByTestId('toggle-thumb')).toHaveStyle({ width: 16, height: 16, backgroundColor: colors.light.outline });
    expect(screen.queryByTestId('toggle-check')).toBeNull();
  });
});
