import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { PosError, type PosConnection, type PosImportRun, type PosService } from '../../../data/pos';
import { ThemeProvider } from '../../../theme';
import { PosErrorToast } from '../PosErrorToast';
import { PosScreen } from '../PosScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const NOW = new Date(2026, 11, 23, 22, 0);
const at = (d: number, h = 21) => new Date(2026, 11, d, h, 0).toISOString();
const TOKEN = 'super-secret-key-777';

const CONN: PosConnection = {
  provider: 'poster', account: 'pekarnia-zhyto', status: 'connected', import_time: '21:00', pickup_from: '21:30', pickup_to: '22:30',
  publish_immediately: true, last_error_code: null, last_error_at: null, last_success_at: at(23), last_failed_run_id: null,
  last_warning_run_id: null, version: 1, created_at: at(20), updated_at: at(23),
};
const run = (o: Partial<PosImportRun>): PosImportRun => ({
  id: 'r1', kind: 'stock', trigger: 'schedule', status: 'succeeded', created: 0, updated: 0, skipped: 0, floor_applied: 0,
  error_code: null, warning_code: null, created_at: at(23), started_at: at(23), finished_at: at(23), ...o,
});
const RUNS = [
  run({ id: 'r1', created: 8, updated: 2, skipped: 1, floor_applied: 2, created_at: at(23) }),
  run({ id: 'r2', created: 7, created_at: at(22) }),
  run({ id: 'r3', created: 9, updated: 1, created_at: at(20) }),
];

function fake(over: Partial<{ [K in keyof PosService]: jest.Mock }> = {}) {
  return {
    get: jest.fn().mockResolvedValue(CONN),
    connect: jest.fn().mockResolvedValue(CONN),
    updateSettings: jest.fn().mockImplementation(async (p) => ({ ...CONN, ...p })),
    disconnect: jest.fn().mockResolvedValue(undefined),
    listImports: jest.fn().mockResolvedValue(RUNS),
    importNow: jest.fn().mockResolvedValue({ id: 'r9' }),
    ...over,
  };
}
const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const open = async (svc: ReturnType<typeof fake>) => {
  const user = userEvent.setup();
  const onBack = jest.fn();
  await wrap(<PosScreen service={svc as unknown as PosService} onBack={onBack} />);
  return { user, onBack };
};

beforeEach(() => jest.useFakeTimers({ now: NOW, advanceTimers: true }));
afterEach(() => jest.useRealTimers());

describe('Каса · не підключено (TC-1.18)', () => {
  const notConnected = () => fake({ get: jest.fn().mockResolvedValue(null), listImports: jest.fn().mockResolvedValue([]) });

  it('заголовок, банер, поля акаунта й ключа з підказками, кнопка «Підключити»', async () => {
    await open(notConnected());
    expect(await screen.findByRole('header', { name: 'Каса' })).toBeOnTheScreen();
    expect(screen.getByText('Меню й залишки підтягуватимуться з Poster, а лоти створюватимуться автоматично.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Акаунт Poster')).toBeOnTheScreen();
    expect(screen.getByText('Частина адреси до .joinposter.com')).toBeOnTheScreen();
    expect(screen.getByLabelText('Ключ інтеграції')).toBeOnTheScreen();
    expect(screen.getByText('Адмінка Poster → Доступ → Інтеграції')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Підключити' })).toBeOnTheScreen();
    expect(screen.queryByText('Відключити касу')).toBeNull();
  });

  it('ключ приховано (secureTextEntry)', async () => {
    await open(notConnected());
    expect((await screen.findByLabelText('Ключ інтеграції')).props.secureTextEntry).toBe(true);
  });

  it('порожня форма: підказки-помилки, запиту немає', async () => {
    const svc = notConnected();
    const { user } = await open(svc);
    await user.press(await screen.findByRole('button', { name: 'Підключити' }));
    expect(svc.connect).not.toHaveBeenCalled();
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(2);
  });

  it('«Підключити» → connect({account, token}) із обрізаним акаунтом; «перевіряємо»; далі стан «підключено»; ключа в UI немає', async () => {
    let resolve!: (c: PosConnection) => void;
    const svc = notConnected();
    svc.connect.mockReturnValue(new Promise<PosConnection>((r) => (resolve = r)));
    const { user } = await open(svc);
    await user.type(await screen.findByLabelText('Акаунт Poster'), ' pekarnia-zhyto ');
    await user.type(screen.getByLabelText('Ключ інтеграції'), TOKEN);
    await user.press(screen.getByRole('button', { name: 'Підключити' }));
    expect(svc.connect).toHaveBeenCalledWith({ account: 'pekarnia-zhyto', token: TOKEN });
    expect(await screen.findByText('Перевіряємо ключ…')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Підключити|Перевіряємо/ })).toBeDisabled();
    await act(async () => resolve(CONN));
    expect(await screen.findByText('Poster підключено · pekarnia-zhyto')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Ключ інтеграції')).toBeNull();
    expect(screen.queryByDisplayValue(TOKEN)).toBeNull();
    expect(screen.queryByText(TOKEN, { exact: false })).toBeNull();
  });

  it('повна адреса акаунта → connect із назвою акаунта без https:// і .joinposter.com', async () => {
    const svc = notConnected();
    const { user } = await open(svc);
    await user.type(await screen.findByLabelText('Акаунт Poster'), 'https://Pekarnia-Zhyto.joinposter.com/');
    await user.type(screen.getByLabelText('Ключ інтеграції'), TOKEN);
    await user.press(screen.getByRole('button', { name: 'Підключити' }));
    expect(svc.connect).toHaveBeenCalledWith({ account: 'pekarnia-zhyto', token: TOKEN });
  });

  it('TC-1.18 / екран 10: ключ не прийнято → повне речення під полем ключа, поля лишаються', async () => {
    const svc = notConnected();
    svc.connect.mockRejectedValue(new PosError('TOKEN_REJECTED'));
    const { user } = await open(svc);
    await user.type(await screen.findByLabelText('Акаунт Poster'), 'pekarnia-zhyto');
    await user.type(screen.getByLabelText('Ключ інтеграції'), TOKEN);
    await user.press(screen.getByRole('button', { name: 'Підключити' }));
    expect(await screen.findByText('Poster не прийняв ключ. Перевірте його в адмінці Poster і вставте ще раз.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Акаунт Poster')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Підключити' })).toBeEnabled();
  });

  it('Gate 3: ключ іншого акаунта Poster → речення під полем акаунта', async () => {
    const svc = notConnected();
    svc.connect.mockRejectedValue(new PosError('ACCOUNT_MISMATCH'));
    const { user } = await open(svc);
    await user.type(await screen.findByLabelText('Акаунт Poster'), 'pekarnia-zhyto');
    await user.type(screen.getByLabelText('Ключ інтеграції'), TOKEN);
    await user.press(screen.getByRole('button', { name: 'Підключити' }));
    expect(await screen.findByText('Ключ належить іншому акаунту Poster. Перевірте назву закладу.')).toBeOnTheScreen();
    expect(screen.queryByText(/Сервер не прийняв дані/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Підключити' })).toBeEnabled();
  });

  it('мережева помилка → повне речення з діями, не «NETWORK»', async () => {
    const svc = notConnected();
    svc.connect.mockRejectedValue(new PosError('NETWORK'));
    const { user } = await open(svc);
    await user.type(await screen.findByLabelText('Акаунт Poster'), 'a-b');
    await user.type(screen.getByLabelText('Ключ інтеграції'), TOKEN);
    await user.press(screen.getByRole('button', { name: 'Підключити' }));
    expect(await screen.findByText(/Не вдалося підключити.*\.$/)).toBeOnTheScreen();
    expect(screen.queryByText('NETWORK')).toBeNull();
  });
});

describe('Каса · підключена (TC-2.12, 3.3, 10.3)', () => {
  it('банер успіху, час імпорту, вікно видачі, перемикач; поля ключа немає; токена немає', async () => {
    await open(fake());
    expect(await screen.findByText('Poster підключено · pekarnia-zhyto')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('21:00')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('21:30–22:30')).toBeOnTheScreen();
    expect(screen.getByLabelText('Час щоденного імпорту')).toBeOnTheScreen();
    expect(screen.getByLabelText('Вікно видачі')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Публікувати одразу' })).toBeChecked();
    expect(screen.getByText('Якщо вимкнути, лоти спершу стануть чернетками.')).toBeOnTheScreen();
    expect(
      screen.getByText('Лоти створюються з товарів, що мають залишок у Poster. Страви з техкартою додавайте через Snap & Sell.'),
    ).toBeOnTheScreen();
    expect(screen.queryByLabelText('Ключ інтеграції')).toBeNull();
    expect(screen.getByRole('button', { name: 'Відключити касу' })).toBeOnTheScreen();
  });

  it('перемикач «Публікувати одразу» → updateSettings({publish_immediately:false})', async () => {
    const svc = fake();
    const { user } = await open(svc);
    await user.press(await screen.findByRole('switch', { name: 'Публікувати одразу' }));
    expect(svc.updateSettings).toHaveBeenCalledWith({ publish_immediately: false });
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Публікувати одразу' })).not.toBeChecked());
  });

  it('журнал: «Останні імпорти», записи з датами й підсумками, мітка про собівартість із кількістю', async () => {
    await open(fake());
    expect(await screen.findByText('Останні імпорти')).toBeOnTheScreen();
    expect(screen.getByText('Сьогодні, 21:00')).toBeOnTheScreen();
    expect(screen.getByText('Створено 8, оновлено 2, пропущено 1')).toBeOnTheScreen();
    expect(screen.getByText('Ціну піднято до собівартості · 2')).toBeOnTheScreen();
    expect(screen.getByText('Вчора, 21:00')).toBeOnTheScreen();
    expect(screen.getByText('Створено 7, оновлено 0, пропущено 0')).toBeOnTheScreen();
    expect(screen.getByText('20 грудня, 21:00')).toBeOnTheScreen();
    expect(screen.getByText('Створено 9, оновлено 1, пропущено 0')).toBeOnTheScreen();
    expect(screen.getAllByText(/Ціну піднято до собівартості/)).toHaveLength(1);
  });

  it('порожній журнал → «Імпортів ще не було»', async () => {
    await open(fake({ listImports: jest.fn().mockResolvedValue([]) }));
    expect(await screen.findByText('Імпортів ще не було')).toBeOnTheScreen();
  });

  it('помилка журналу → повне речення й «Спробувати ще раз» повторює запит', async () => {
    const listImports = jest.fn().mockRejectedValueOnce(new PosError('UNAVAILABLE')).mockResolvedValue(RUNS);
    const { user } = await open(fake({ listImports }));
    expect(await screen.findByText(/Не вдалося завантажити журнал.*\.$/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Сьогодні, 21:00')).toBeOnTheScreen();
    expect(listImports).toHaveBeenCalledTimes(2);
  });

  it('«Імпортувати зараз» → POST, потім оновлення журналу; кнопка неактивна під час запуску', async () => {
    let resolve!: (v: { id: string }) => void;
    const importNow = jest.fn().mockReturnValue(new Promise((r) => (resolve = r)));
    const listImports = jest.fn().mockResolvedValue(RUNS);
    const { user } = await open(fake({ importNow, listImports }));
    await screen.findByText('Сьогодні, 21:00');
    await user.press(screen.getByRole('button', { name: 'Імпортувати зараз' }));
    expect(importNow).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Імпортувати зараз|Імпортуємо/ })).toBeDisabled();
    const before = listImports.mock.calls.length;
    await act(async () => resolve({ id: 'r9' }));
    await waitFor(() => expect(listImports.mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Імпортувати зараз' })).toBeEnabled());
  });

  it('503 при запуску імпорту → повне речення, кнопка знову активна', async () => {
    const { user } = await open(fake({ importNow: jest.fn().mockRejectedValue(new PosError('UNAVAILABLE')) }));
    await user.press(await screen.findByRole('button', { name: 'Імпортувати зараз' }));
    expect(await screen.findByText(/Poster зараз недоступний.*\.$/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Імпортувати зараз' })).toBeEnabled();
  });
});

describe('Каса · відключення (TC-6.9, UC-6)', () => {
  it('діалог із текстами макета; «Скасувати» не викликає disconnect', async () => {
    const svc = fake();
    const { user } = await open(svc);
    await user.press(await screen.findByRole('button', { name: 'Відключити касу' }));
    expect(await screen.findByText('Відключити касу?')).toBeOnTheScreen();
    expect(screen.getByText('Меню й лоти лишаться, нові імпорти зупиняться.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(svc.disconnect).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('Відключити касу?')).toBeNull());
    expect(screen.getByText('Poster підключено · pekarnia-zhyto')).toBeOnTheScreen();
  });

  it('«Відключити» → disconnect() → екран «не підключено»', async () => {
    const svc = fake();
    const { user } = await open(svc);
    await user.press(await screen.findByRole('button', { name: 'Відключити касу' }));
    await user.press(await screen.findByRole('button', { name: 'Відключити' }));
    expect(svc.disconnect).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText('Ключ інтеграції')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Підключити' })).toBeOnTheScreen();
  });
});

describe('Каса · помилка імпорту (TC-8.6, екран 12)', () => {
  const failed = (code: 'token_rejected' | 'pos_unavailable') => ({ ...CONN, status: code === 'token_rejected' ? ('error' as const) : ('connected' as const), last_error_code: code, last_error_at: at(23), last_failed_run_id: 'r1' });
  const runs = (code: 'token_rejected' | 'pos_unavailable') => [run({ id: 'r1', status: 'failed', error_code: code }), run({ id: 'r2', created: 8, updated: 2, skipped: 1, created_at: at(22) }), run({ id: 'r3', created: 7, created_at: at(20) })];

  it('ключ не прийнято: банер, запис журналу «Не вдалося: …», дія «Підключити знову»', async () => {
    const svc = fake({ get: jest.fn().mockResolvedValue(failed('token_rejected')), listImports: jest.fn().mockResolvedValue(runs('token_rejected')) });
    await open(svc);
    expect(await screen.findByText('Не вдалося імпортувати залишки. Poster не прийняв ключ — підключіть касу ще раз.')).toBeOnTheScreen();
    expect(screen.getByText('Не вдалося: Poster не прийняв ключ')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Підключити знову' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).toBeNull();
    expect(screen.getByText('Створено 8, оновлено 2, пропущено 1')).toBeOnTheScreen();
  });

  it('«Підключити знову» показує поля акаунта й ключа (ключ порожній)', async () => {
    const { user } = await open(fake({ get: jest.fn().mockResolvedValue(failed('token_rejected')), listImports: jest.fn().mockResolvedValue(runs('token_rejected')) }));
    await user.press(await screen.findByRole('button', { name: 'Підключити знову' }));
    expect(await screen.findByLabelText('Ключ інтеграції')).toBeOnTheScreen();
    expect(screen.getByLabelText('Ключ інтеграції').props.value ?? '').toBe('');
  });

  it('Poster недоступний: інший банер і дія «Спробувати ще раз» (запускає імпорт), без «Підключити знову»', async () => {
    const svc = fake({ get: jest.fn().mockResolvedValue(failed('pos_unavailable')), listImports: jest.fn().mockResolvedValue(runs('pos_unavailable')) });
    const { user } = await open(svc);
    expect(await screen.findByText(/Poster зараз недоступний/)).toBeOnTheScreen();
    expect(screen.getByText('Не вдалося: Poster недоступний')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Підключити знову' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(svc.importNow).toHaveBeenCalledTimes(1);
  });
});

describe('Каса · доступ (TC-9.5) і мережа', () => {
  it('403 (касир) → повне речення про доступ, без полів форми', async () => {
    await open(fake({ get: jest.fn().mockRejectedValue(new PosError('FORBIDDEN')) }));
    expect(await screen.findByText('Немає доступу до цієї дії. Увійдіть під іншим обліковим записом.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Ключ інтеграції')).toBeNull();
  });

  it('збій завантаження стану → повне речення й «Спробувати ще раз»', async () => {
    const get = jest.fn().mockRejectedValueOnce(new PosError('NETWORK')).mockResolvedValue(CONN);
    const { user } = await open(fake({ get }));
    expect(await screen.findByText(/Не вдалося завантажити.*\.$/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Poster підключено · pekarnia-zhyto')).toBeOnTheScreen();
  });

  it('«Назад» у шапці', async () => {
    const { user, onBack } = await open(fake());
    await screen.findByText('Останні імпорти');
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('PosErrorToast (TC-8.7, TC-10.4–10.5)', () => {
  const failedConn = (id: string | null, warn: string | null = null): PosConnection => ({ ...CONN, last_failed_run_id: id, last_warning_run_id: warn, last_error_code: id ? 'pos_unavailable' : null });
  const toast = (c: PosConnection | null, importErrors = true) => (
    <ThemeProvider><PosErrorToast connection={c} importErrors={importErrors} /></ThemeProvider>
  );

  it('нова last_failed_run_id → картка один раз; повторне опитування з тим самим id — без дубля', async () => {
    const r = await render(toast(failedConn('run-1')));
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    await r.rerender(toast(failedConn('run-1')));
    await r.rerender(toast(failedConn('run-1')));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('після закриття той самий id не повертає картку; новий id — повертає', async () => {
    const r = await render(toast(failedConn('run-1')));
    await screen.findAllByRole('alert');
    await r.rerender(toast(failedConn('run-1')));
    await r.rerender(toast(failedConn('run-2')));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('перемикач importErrors вимкнено → картки немає', async () => {
    await render(toast(failedConn('run-1'), false));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('без збою й без підключення → картки немає', async () => {
    await render(toast(failedConn(null)));
    expect(screen.queryByRole('alert')).toBeNull();
    await render(toast(null));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
