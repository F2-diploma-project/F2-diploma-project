import { act, render, screen, userEvent } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import { createMemoryStorage } from '../../../data/api/storage';
import { createAttentionLog } from '../../../data/offline/attention';
import { createConnectionStore } from '../../../data/offline/connection';
import { createOfflineQueue, type QueuedRedeem } from '../../../data/offline/queue';
import { createSync, type SendResult } from '../../../data/offline/sync';
import { AttentionList } from '../AttentionList';
import { ConnectionBanner, sendingText } from '../ConnectionBanner';
import { OfflineProvider } from '../OfflineProvider';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const action = (n: number): QueuedRedeem => ({
  id: `act-${n}`,
  order_id: `order-${n}`,
  ref: { confirmation_code: 'K7Q-4M2' },
  handed_over_at: new Date(2026, 11, 29, 14, 10 + n).toISOString(),
  allow_late: false,
  lot_name: 'Сет «Круасан + кава»',
  quantity: 2,
});

async function setup(replies: (SendResult | Promise<SendResult>)[]) {
  await AsyncStorage.clear();
  const scope = () => ({ login: 'cashier.olena', venueId: 'venue-1' });
  const queue = createOfflineQueue(createMemoryStorage(), scope);
  const attention = createAttentionLog(AsyncStorage, scope);
  const connection = createConnectionStore();
  const sync = createSync({ queue, attention, connection, send: async () => (await replies.shift()) ?? { kind: 'ok' } });
  const wrap = (ui: ReactElement) =>
    render(
      <ThemeProvider>
        <OfflineProvider sync={sync} attention={attention}>
          {ui}
        </OfflineProvider>
      </ThemeProvider>,
    );
  return { queue, attention, connection, sync, wrap };
}

describe('банери відправки (PRD 8, FR-8.15, FR-8.10)', () => {
  it('кількість видач — з правильним закінченням', () => {
    expect(sendingText(1)).toBe('Відправляємо 1 видачу…');
    expect(sendingText(2)).toBe('Відправляємо 2 видачі…');
    expect(sendingText(5)).toBe('Відправляємо 5 видач…');
  });

  it('«Відправляємо 2 видачі…» під час відправки, потім «Усе відправлено», що зникає', async () => {
    jest.useFakeTimers();
    let release: (r: SendResult) => void = () => undefined;
    const t = await setup([new Promise<SendResult>((r) => (release = r))]);
    await t.queue.add(action(1));
    await t.queue.add(action(2));
    await t.wrap(<ConnectionBanner store={t.connection} />);
    let run: Promise<void> = Promise.resolve();
    await act(async () => {
      run = t.sync.run();
    });
    expect(screen.getByText('Відправляємо 2 видачі…')).toBeOnTheScreen();
    await act(async () => {
      release({ kind: 'ok' });
      await run;
    });
    expect(screen.getByText('Усе відправлено')).toBeOnTheScreen();
    await act(async () => void jest.advanceTimersByTime(3000));
    expect(screen.queryByTestId('banner')).toBeNull();
    jest.useRealTimers();
  });

  it('відмова сервера — червоний банер і запис у «Потребують уваги»; «Зрозуміло» прибирає його', async () => {
    const user = userEvent.setup();
    const t = await setup([{ kind: 'conflict', reason: 'used', at: new Date(2026, 11, 29, 14, 10).toISOString() }]);
    await t.queue.add(action(1));
    await t.wrap(
      <>
        <ConnectionBanner store={t.connection} />
        <AttentionList />
      </>,
    );
    await act(async () => t.sync.run());
    expect(screen.getByText('Видачі, що потребують уваги: 1')).toBeOnTheScreen();
    expect(screen.getByText('Сет «Круасан + кава» × 2')).toBeOnTheScreen();
    expect(screen.getByText('Це замовлення вже видав інший співробітник о 14:10. Вашу видачу о 14:11 не зараховано.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Зрозуміло' }));
    expect(screen.queryByText(/вже видав інший/)).toBeNull();
    expect(screen.queryByText(/потребують уваги/)).toBeNull();
  });

  it('без звʼязку банер «Немає звʼязку» важливіший за інші', async () => {
    const t = await setup([{ kind: 'conflict', reason: 'other', at: null }]);
    await t.queue.add(action(1));
    await t.wrap(<ConnectionBanner store={t.connection} />);
    await act(async () => t.sync.run());
    await act(async () => t.connection.report('offline'));
    expect(screen.getByText(/^Немає звʼязку/)).toBeOnTheScreen();
    expect(screen.queryByText(/потребують уваги/)).toBeNull();
  });
});
