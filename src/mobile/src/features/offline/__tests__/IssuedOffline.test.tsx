import { render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { IssuedScreen } from '../../pickup/IssuedScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

describe('Видано без звʼязку (FR-8.11)', () => {
  it('видача в черзі — «Видачу збережено на телефоні…», а не «Запис додано в журнал»', async () => {
    const redemption = { order_id: 'o-1', confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: new Date(2026, 11, 29, 14, 12).toISOString(), late: false, queued: true };
    await render(<ThemeProvider><IssuedScreen redemption={redemption} onNext={jest.fn()} /></ThemeProvider>);
    expect(screen.getByText('Видачу збережено на телефоні. Її буде відправлено, щойно зʼявиться звʼязок.')).toBeOnTheScreen();
    expect(screen.queryByText(/Запис додано в журнал/)).toBeNull();
  });
});
