import { render, screen, userEvent, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockNetworkService } from '../../../data/mockNetwork';
import { ThemeProvider } from '../../../theme';
import { typeScale } from '../../../theme/tokens';
import { CopyDiscountScreen } from '../CopyDiscountScreen';
import { NetworkScreen } from '../NetworkScreen';
import { PointsScreen } from '../PointsScreen';
import { SwitchVenueScreen } from '../SwitchVenueScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const service = (opts: Parameters<typeof createMockNetworkService>[0] = {}) => createMockNetworkService({ delayMs: 0, ...opts });

describe('«Мережа» власника (PRD 7)', () => {
  it('підсумок усіх точок і порівняння від більшого доходу; призупинена точка позначена', async () => {
    await wrap(<NetworkScreen service={service()} onOpenPoint={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('Пекарні «Хліб»')).toBeOnTheScreen();
    expect(screen.getByText('3 111,50 ₴')).toBeOnTheScreen();
    expect(screen.getByText('105 шт')).toBeOnTheScreen();
    const cards = screen.getAllByTestId('point-card');
    expect(within(cards[0]!).getByText('Пекарня «Хліб» — Поділ')).toBeOnTheScreen();
    expect(within(cards[0]!).getByText('1 842,50 ₴ · 61 шт')).toBeOnTheScreen();
    expect(within(cards[2]!).getByText('Призупинено')).toBeOnTheScreen();
  });

  it('30 днів, перехід у точку й рядки журналу, експорту, знижки', async () => {
    const onOpenPoint = jest.fn();
    const onOpen = jest.fn();
    const user = userEvent.setup();
    await wrap(<NetworkScreen service={service()} onOpenPoint={onOpenPoint} onOpen={onOpen} />);
    await user.press(await screen.findByRole('tab', { name: '30 днів' }));
    expect(await screen.findByText('12 887,00 ₴')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /^Пекарня «Хліб» — Печерськ/ }));
    expect(onOpenPoint).toHaveBeenCalledWith({ id: 'point-pechersk', name: 'Пекарня «Хліб» — Печерськ' });
    await user.press(screen.getByRole('button', { name: 'Журнал продажів, Продажі всіх точок' }));
    await user.press(screen.getByRole('button', { name: 'Експорт для бухгалтера, Один файл по всіх точках' }));
    await user.press(screen.getByRole('button', { name: 'Знижка до закриття для всіх точок, Скопіювати правило з однієї точки' }));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['sales', 'export', 'closing-discount']);
  });

  it('заголовок «Порівняння точок» — title/small, як інші заголовки розділів', async () => {
    await wrap(<NetworkScreen service={service()} onOpenPoint={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByRole('header', { name: 'Порівняння точок' })).toHaveStyle({ fontSize: typeScale.titleSmall.fontSize });
  });

  it('порожня мережа', async () => {
    await wrap(<NetworkScreen service={service({ empty: true })} onOpenPoint={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('У мережі ще немає точок')).toBeOnTheScreen();
  });

  it('помилка з повтором', async () => {
    await wrap(<NetworkScreen service={service({ fail: true })} onOpenPoint={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('Немає звʼязку')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });

  it('довгу назву точки не обрізано (рішення Марії, 2026-12-29)', async () => {
    await wrap(<NetworkScreen service={service()} onOpenPoint={jest.fn()} onOpen={jest.fn()} />);
    const long = await screen.findByText('Пекарня «Хліб» — Оболонь, біля станції метро «Мінська»');
    expect(long.props.numberOfLines).toBeUndefined();
  });
});

describe('«Точки» і «Змінити точку»', () => {
  it('у «Точках» робоча точка відкривається, призупинена — ні', async () => {
    const onOpen = jest.fn();
    const user = userEvent.setup();
    await wrap(<PointsScreen service={service()} onOpen={onOpen} />);
    await user.press(await screen.findByRole('button', { name: /^Пекарня «Хліб» — Поділ/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'point-podil' }));
    expect(screen.queryByRole('button', { name: /Оболонь/ })).toBeNull();
    expect(screen.getByText('Призупинено')).toBeOnTheScreen();
  });

  it('«Усі точки» і робочі точки; поточна позначена; вибір перемикає', async () => {
    const onSwitch = jest.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    await wrap(<SwitchVenueScreen service={service()} currentId="point-podil" onSwitch={onSwitch} onClose={jest.fn()} />);
    expect(await screen.findByRole('checkbox', { name: 'Усі точки, зведені цифри мережі' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Пекарня «Хліб» — Поділ/ })).toBeChecked();
    expect(screen.queryByText(/Оболонь/)).toBeNull();
    await user.press(screen.getByRole('checkbox', { name: 'Усі точки, зведені цифри мережі' }));
    expect(onSwitch).toHaveBeenCalledWith(null);
  });

  it('недоступна точка → пояснення', async () => {
    const onSwitch = jest.fn().mockRejectedValue(new Error('NOT_FOUND'));
    const user = userEvent.setup();
    await wrap(<SwitchVenueScreen service={service()} currentId={null} onSwitch={onSwitch} onClose={jest.fn()} />);
    await user.press(await screen.findByRole('checkbox', { name: /^Пекарня «Хліб» — Печерськ/ }));
    expect(await screen.findByText('Ця точка недоступна. Оновіть список і спробуйте ще раз.')).toBeOnTheScreen();
  });
});

describe('«Знижка до закриття для всіх точок»', () => {
  it('правило кожної точки, підтвердження і тост', async () => {
    const user = userEvent.setup();
    await wrap(<CopyDiscountScreen service={service()} onBack={jest.fn()} onClose={jest.fn()} />);
    expect(await screen.findByText('20:00 −30 % · 21:00 −50 %')).toBeOnTheScreen();
    expect(screen.getByText('Вимкнено')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /^Пекарня «Хліб» — Поділ/ }));
    expect(screen.getByText('Замінити правило в інших точках?')).toBeOnTheScreen();
    expect(screen.getByText(/Правило буде записано в 2 точки\. Їхні поточні правила буде замінено\./)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Замінити' }));
    expect(await screen.findByText('Правило записано в 2 точки')).toBeOnTheScreen();
    expect(await screen.findAllByText('20:00 −30 % · 21:00 −50 %')).toHaveLength(3);
  });
});
