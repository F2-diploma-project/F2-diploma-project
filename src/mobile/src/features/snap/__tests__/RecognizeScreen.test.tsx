import { act, render, screen, waitFor, within } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { createMockBackend } from '../../../data/mockStore';
import { ApiRequestError, createApiClient, type FetchFn } from '../../../data/api/client';
import { createApiRecognitionService } from '../../../data/api/recognition';
import { createMemoryStorage } from '../../../data/api/storage';
import { RecognizeScreen } from '../RecognizeScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const start = async (opts: Parameters<typeof createMockBackend>[0]) => {
  const backend = createMockBackend({ delayMs: 0, processingPolls: 1, ...opts });
  const { job_id } = await backend.recognition.createJob({ uri: 'file:///shot.jpg', mimeType: 'image/jpeg', fileSize: 1 });
  const onResult = jest.fn();
  const onFailed = jest.fn();
  await render(<ThemeProvider><RecognizeScreen jobId={job_id} service={backend.recognition} pollMs={0} onResult={onResult} onFailed={onFailed} onBack={jest.fn()} /></ThemeProvider>);
  return { job_id, onResult, onFailed };
};

describe('Розпізнавання', () => {
  it('показує хід і передає результат', async () => {
    const { job_id, onResult } = await start({});
    expect(screen.getByText('Розпізнаємо позиції…')).toBeOnTheScreen();
    expect(screen.getByText('Snap & Sell')).toBeOnTheScreen();
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(job_id));
  });

  it('нічого не знайдено → екран помилки', async () => {
    const { onFailed } = await start({ recognition: 'empty' });
    await waitFor(() => expect(onFailed).toHaveBeenCalledWith('EMPTY_RESULT'));
  });
});

describe('Розкладка за Figma «09 Розпізнаємо фото» (зауваження Марії, 2026-12-10)', () => {
  it('кроки — рядком із переносом усередині картки ходу, пояснення — під карткою', async () => {
    const backend = createMockBackend({ delayMs: 0, processingPolls: 5 });
    const { job_id } = await backend.recognition.createJob({ uri: 'file:///shot.jpg', mimeType: 'image/jpeg', fileSize: 1 });
    await render(<ThemeProvider><RecognizeScreen jobId={job_id} service={backend.recognition} pollMs={60000} onResult={jest.fn()} onFailed={jest.fn()} onBack={jest.fn()} /></ThemeProvider>);
    const card = screen.getByTestId('recognize-progress');
    expect(within(card).getByTestId('recognize-steps')).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(within(card).getByText('Фото завантажено')).toBeOnTheScreen();
    expect(within(card).getByRole('progressbar')).toBeOnTheScreen();
    expect(within(card).queryByText(/Можна не чекати/)).toBeNull();
    expect(screen.getByText(/Можна не чекати/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Повернутися до лотів' })).toBeOnTheScreen();
  });
});

describe('Розпізнавання з API-сервісом', () => {
  afterEach(() => jest.useRealTimers());

  it('опитує кожні 1,5 с до completed, потім передає результат', async () => {
    jest.useFakeTimers();
    let gets = 0;
    const statuses = ['queued', 'processing', 'completed'];
    const fetchFn: FetchFn = async (input) => {
      const path = String(input).replace('http://api.test', '');
      if (path === '/v1/auth/login') return { ok: true, status: 200, json: async () => ({ access_token: 'a', refresh_token: 'r'.repeat(20), expires_in: 900 }) } as Response;
      const status = statuses[Math.min(gets++, 2)];
      return { ok: true, status: 200, json: async () => ({ id: 'job-1', status, attempts: 1, error_code: null, items: [], created_at: 'x', finished_at: null }) } as Response;
    };
    const client = createApiClient({ baseUrl: 'http://api.test', storage: createMemoryStorage(), fetchFn });
    await client.login('a', 'b');
    const onResult = jest.fn();
    await render(<ThemeProvider><RecognizeScreen jobId="job-1" service={createApiRecognitionService(client)} onResult={onResult} onFailed={jest.fn()} onBack={jest.fn()} /></ThemeProvider>);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(gets).toBe(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(1400); });
    expect(gets).toBe(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(100); });
    expect(gets).toBe(2);
    expect(onResult).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
    expect(gets).toBe(3);
    expect(onResult).toHaveBeenCalledWith('job-1');
    await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
    expect(gets).toBe(3);
  });

  it('збій отримання стану → екран помилки NETWORK', async () => {
    const service = createApiRecognitionService({ get: async () => { throw new ApiRequestError('NETWORK', null); } } as never);
    const onFailed = jest.fn();
    await render(<ThemeProvider><RecognizeScreen jobId="job-1" service={service} onResult={jest.fn()} onFailed={onFailed} onBack={jest.fn()} /></ThemeProvider>);
    await waitFor(() => expect(onFailed).toHaveBeenCalledWith('NETWORK'));
  });
});
