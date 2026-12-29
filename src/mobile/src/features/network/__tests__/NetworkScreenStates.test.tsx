import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockNetworkService } from '../../../data/mockNetwork';
import { ThemeProvider } from '../../../theme';
import { SalesJournalScreen } from '../../analytics/SalesJournalScreen';
import { PointsScreen } from '../PointsScreen';
import { SwitchVenueScreen } from '../SwitchVenueScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const NOW = () => new Date('2026-12-29T12:00:00.000Z');
const service = (opts: Parameters<typeof createMockNetworkService>[0] = {}) => createMockNetworkService({ delayMs: 0, now: NOW, ...opts });
const VENUES = [
  { id: 'point-podil', name: 'Пекарня «Хліб» — Поділ' },
  { id: 'point-obolon', name: 'Пекарня «Хліб» — Оболонь' },
];

describe('зведений журнал мережі', () => {
  it('фільтр за точкою передає точку в запит', async () => {
    const base = service();
    const sales = jest.fn(base.sales);
    const user = userEvent.setup();
    await wrap(<SalesJournalScreen service={{ sales }} venues={VENUES} onBack={jest.fn()} onClose={jest.fn()} now={NOW} />);
    await user.press(await screen.findByRole('radio', { name: 'Пекарня «Хліб» — Оболонь' }));
    expect(sales).toHaveBeenLastCalledWith(expect.objectContaining({ venue_id: 'point-obolon' }));
    await user.press(screen.getByRole('radio', { name: 'Усі точки' }));
    expect(sales).toHaveBeenLastCalledWith(expect.objectContaining({ venue_id: undefined }));
  });

  it('збій → «Спробувати ще раз»', async () => {
    const user = userEvent.setup();
    await wrap(<SalesJournalScreen service={service({ fail: true })} venues={VENUES} onBack={jest.fn()} onClose={jest.fn()} now={NOW} />);
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Немає звʼязку')).toBeOnTheScreen();
  });
});

describe('вибір точки', () => {
  it('поточна точка — просто закрити; недоступна — помилка', async () => {
    const onClose = jest.fn();
    const onSwitch = jest.fn().mockRejectedValue(new Error('x'));
    const user = userEvent.setup();
    await wrap(<SwitchVenueScreen service={service()} currentId={null} onSwitch={onSwitch} onClose={onClose} />);
    await user.press(await screen.findByTestId('switch-all'));
    expect(onClose).toHaveBeenCalled();
    await user.press(screen.getAllByTestId('switch-point')[0]!);
    expect(await screen.findByText('Ця точка недоступна. Оновіть список і спробуйте ще раз.')).toBeOnTheScreen();
  });

  it('точки не завантажились → повтор', async () => {
    const user = userEvent.setup();
    await wrap(<SwitchVenueScreen service={service({ fail: true })} currentId={null} onSwitch={jest.fn()} onClose={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Немає звʼязку')).toBeOnTheScreen();
  });
});

describe('«Точки» власника — стани', () => {
  it('збій → повтор', async () => {
    const user = userEvent.setup();
    await wrap(<PointsScreen service={service({ fail: true })} onOpen={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Немає звʼязку')).toBeOnTheScreen();
  });

  it('порожня мережа', async () => {
    await wrap(<PointsScreen service={service({ empty: true })} onOpen={jest.fn()} />);
    expect(await screen.findByText('У мережі ще немає точок')).toBeOnTheScreen();
  });
});
