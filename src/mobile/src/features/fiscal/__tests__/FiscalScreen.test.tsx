import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { FiscalError, type FiscalConnection, type FiscalService } from '../../../data/fiscal';
import { ThemeProvider } from '../../../theme';
import { FiscalScreen } from '../FiscalScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const OFF: FiscalConnection = { connected: false, provider: null, enabled: false, status: null, last_error_code: null, connected_at: null };
const ON: FiscalConnection = { connected: true, provider: 'checkbox', enabled: true, status: 'connected', last_error_code: null, connected_at: '2026-12-29T10:00:00.000Z' };

function fake(over: Partial<Record<keyof FiscalService, jest.Mock>> = {}) {
  return {
    get: jest.fn().mockResolvedValue(OFF),
    connect: jest.fn().mockResolvedValue(ON),
    setEnabled: jest.fn().mockResolvedValue({ ...ON, enabled: false }),
    disconnect: jest.fn().mockResolvedValue(undefined),
    ...over,
  };
}

async function show(service: ReturnType<typeof fake>) {
  const onBack = jest.fn();
  await render(
    <ThemeProvider>
      <FiscalScreen service={service} onBack={onBack} />
    </ThemeProvider>,
  );
  return { onBack, user: userEvent.setup() };
}

describe('«Фіскальні чеки»', () => {
  it('без каси: пояснення, поля ключа й PIN-коду, «Підключити» лише з правильними даними', async () => {
    const service = fake();
    const { user } = await show(service);

    expect(await screen.findByText('Після кожної оплати система видає чек через вашу касу Checkbox.')).toBeOnTheScreen();
    expect(screen.getByText('Не підключено')).toBeOnTheScreen();
    await user.press(screen.getByText('Підключити'));
    expect(service.connect).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Ключ ліцензії каси'), 'lic-key-123456');
    await user.type(screen.getByLabelText('PIN-код касира'), '1234');
    await user.press(screen.getByText('Підключити'));

    expect(service.connect).toHaveBeenCalledTimes(1);
    expect(service.connect).toHaveBeenCalledWith({ license_key: 'lic-key-123456', pin_code: '1234' });
    expect(await screen.findByText('Каса Checkbox підключена')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Ключ ліцензії каси')).toBeNull();
  });

  it.each([
    ['CREDENTIALS_REJECTED', 'Не вдалося підключитися до Checkbox. Перевірте ключ і PIN-код.'],
    ['UNAVAILABLE', 'Checkbox зараз недоступний. Спробуйте пізніше.'],
  ] as const)('помилка підключення %s — дослівний текст, поля лишаються', async (code, text) => {
    const service = fake({ connect: jest.fn().mockRejectedValue(new FiscalError(code)) });
    const { user } = await show(service);
    await user.type(await screen.findByLabelText('Ключ ліцензії каси'), 'lic-key-123456');
    await user.type(screen.getByLabelText('PIN-код касира'), '1234');
    await user.press(screen.getByText('Підключити'));

    expect(await screen.findByText(text)).toBeOnTheScreen();
    expect(screen.getByLabelText('Ключ ліцензії каси')).toBeOnTheScreen();
  });

  it('перемикач «Видавати чеки»: при збої повертається до значення сервера', async () => {
    const service = fake({ get: jest.fn().mockResolvedValue(ON), setEnabled: jest.fn().mockRejectedValue(new FiscalError('NETWORK')) });
    const { user } = await show(service);

    const toggle = await screen.findByRole('switch', { name: 'Видавати чеки' });
    await user.press(toggle);

    expect(service.setEnabled).toHaveBeenCalledWith(false);
    expect(await screen.findByText('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Видавати чеки' })).toBeChecked());
  });

  it('«Відключити касу»: діалог з текстами; «Скасувати» нічого не видаляє, «Відключити» — один запит', async () => {
    const service = fake({ get: jest.fn().mockResolvedValueOnce(ON).mockResolvedValue(OFF) });
    const { user } = await show(service);

    await user.press(await screen.findByText('Відключити касу'));
    expect(screen.getByText('Відключити касу?')).toBeOnTheScreen();
    expect(screen.getByText('Система перестане видавати чеки, ключ і PIN-код буде видалено. Видані чеки залишаться в журналі.')).toBeOnTheScreen();
    await user.press(screen.getByText('Скасувати'));
    expect(service.disconnect).not.toHaveBeenCalled();

    await user.press(screen.getByText('Відключити касу'));
    await user.press(screen.getByText('Відключити'));
    expect(service.disconnect).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Не підключено')).toBeOnTheScreen();
  });

  it('збережені ключі Checkbox відхилив — пояснення й форма для нового підключення', async () => {
    const service = fake({ get: jest.fn().mockResolvedValue({ ...ON, status: 'error', last_error_code: 'credentials_rejected' }) });
    await show(service);

    expect(await screen.findByText('Не вдалося підключитися до Checkbox. Перевірте ключ і PIN-код.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Ключ ліцензії каси')).toBeOnTheScreen();
    expect(screen.getByText('Відключити касу')).toBeOnTheScreen();
  });
});
