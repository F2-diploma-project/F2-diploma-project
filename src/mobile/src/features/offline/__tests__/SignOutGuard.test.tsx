import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { ThemeProvider } from '../../../theme';
import { createMemoryStorage } from '../../../data/api/storage';
import { createOfflineQueue } from '../../../data/offline/queue';
import { useSignOutGuard } from '../useSignOutGuard';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

function Host({ signOut, queue, sendNow }: { signOut: () => void; queue: ReturnType<typeof createOfflineQueue>; sendNow: () => void }) {
  const guard = useSignOutGuard(signOut, { queue, sendNow });
  return (
    <>
      <Pressable accessibilityRole="button" onPress={guard.onSignOut}>
        <Text>Вийти</Text>
      </Pressable>
      {guard.dialog}
    </>
  );
}

async function setup(count: number) {
  const queue = createOfflineQueue(createMemoryStorage(), () => ({ login: 'cashier.olena', venueId: 'venue-1' }));
  for (let i = 0; i < count; i += 1) {
    await queue.add({ id: `a-${i}`, order_id: `o-${i}`, ref: { confirmation_code: 'K7Q-4M2' }, handed_over_at: new Date().toISOString(), allow_late: false, lot_name: 'Сет', quantity: 1 });
  }
  const signOut = jest.fn();
  const sendNow = jest.fn();
  await render(
    <ThemeProvider>
      <PaperProvider>
        <Host signOut={signOut} queue={queue} sendNow={sendNow} />
      </PaperProvider>
    </ThemeProvider>,
  );
  return { signOut, sendNow, user: userEvent.setup() };
}

describe('вихід із невідправленими видачами (PRD 8, FR-8.20, рішення Марії)', () => {
  it('черга порожня — вихід як завжди', async () => {
    const t = await setup(0);
    await t.user.press(screen.getByRole('button', { name: 'Вийти' }));
    await waitFor(() => expect(t.signOut).toHaveBeenCalled());
  });

  it('у черзі 2 видачі — діалог, вийти не можна; «Відправити зараз» запускає відправку', async () => {
    const t = await setup(2);
    await t.user.press(screen.getByRole('button', { name: 'Вийти' }));
    expect(await screen.findByText('Видачі ще не відправлено: 2')).toBeOnTheScreen();
    expect(screen.getByText('Вийти можна, коли їх буде відправлено. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await t.user.press(screen.getByRole('button', { name: 'Відправити зараз' }));
    expect(t.sendNow).toHaveBeenCalled();
    expect(t.signOut).not.toHaveBeenCalled();
  });

  it('«Зрозуміло» закриває діалог без виходу', async () => {
    const t = await setup(1);
    await t.user.press(screen.getByRole('button', { name: 'Вийти' }));
    await t.user.press(await screen.findByRole('button', { name: 'Зрозуміло' }));
    await waitFor(() => expect(screen.queryByText('Видачі ще не відправлено: 1')).toBeNull());
    expect(t.signOut).not.toHaveBeenCalled();
  });
});
