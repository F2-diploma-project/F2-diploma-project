import { act, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { createConnectionStore } from '../../../data/offline/connection';
import { ConnectionBanner, offlineText } from '../ConnectionBanner';

const wrap = (ui: React.ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);

describe('банер стану звʼязку (PRD 8, FR-8.3)', () => {
  it('текст: час останнього оновлення за місцевим часом; без нього — лише «Немає звʼязку»', () => {
    const at = new Date(2026, 11, 29, 14, 5).toISOString();
    expect(offlineText(at)).toBe('Немає звʼязку · дані від 14:05');
    expect(offlineText(null)).toBe('Немає звʼязку');
  });

  it('онлайн банера немає; без звʼязку — попередження з часом даних; повернувся звʼязок — банер зникає', async () => {
    let now = new Date(2026, 11, 29, 14, 5);
    const store = createConnectionStore(() => now);
    store.report('online');
    await wrap(<ConnectionBanner store={store} />);
    expect(screen.queryByTestId('banner')).toBeNull();

    now = new Date(2026, 11, 29, 14, 40);
    await act(async () => store.report('offline'));
    expect(screen.getByText('Немає звʼязку · дані від 14:05')).toBeOnTheScreen();

    await act(async () => store.report('online'));
    expect(screen.queryByTestId('banner')).toBeNull();
  });
});
