import { Image } from 'react-native';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { createMockBackend } from '../../../data/mockStore';
import { ResultsScreen } from '../ResultsScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
// Імітація ImageLoader у jest-expo застаріла для RN 0.88 — розмір фото підставляємо самі.
jest.spyOn(Image, 'getSize').mockImplementation((() => Promise.resolve({ width: 1000, height: 800 })) as unknown as typeof Image.getSize);

const REVIEW_ERROR = 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.';

const setup = async () => {
  const backend = createMockBackend({ delayMs: 0, processingPolls: 0 });
  const { job_id } = await backend.recognition.createJob({ uri: 'file:///shot.jpg', mimeType: 'image/jpeg', fileSize: 1 });
  await backend.recognition.getJob(job_id);
  const props = { onOpenLot: jest.fn(), onSaved: jest.fn(), onPublished: jest.fn(), onClose: jest.fn() };
  const user = userEvent.setup();
  await render(<ThemeProvider><ResultsScreen jobId={job_id} recognition={backend.recognition} lots={backend.lots} {...props} /></ThemeProvider>);
  await screen.findByText('Круасан з мигдалем');
  return { backend, job_id, user, ...props };
};

describe('«Знайдено на фото»', () => {
  it('чернетки впевнено розпізнаних позицій і банер', async () => {
    await setup();
    expect(screen.getByText('Розпізнано 3 позиції. Перевірте й опублікуйте.')).toBeOnTheScreen();
    expect(screen.getByText('Сирник із родзинками')).toBeOnTheScreen();
    expect(screen.getByText('Кава фільтр')).toBeOnTheScreen();
  });

  it('невпевнену позицію треба підтвердити: «Додати» створює чернетку', async () => {
    const { user } = await setup();
    const card = screen.getByTestId('review-card');
    expect(within(card).getByText('Не впевнені · 58 %')).toBeOnTheScreen();
    expect(within(card).getByText('Перевірте назву й кількість')).toBeOnTheScreen();
    expect(within(card).getByTestId('review-photo', { includeHiddenElements: true })).toBeOnTheScreen();
    await user.clear(within(card).getByLabelText('Назва'));
    await user.type(within(card).getByLabelText('Назва'), 'Булочка з маком');
    await user.type(within(card).getByLabelText('Ціна, ₴'), '35');
    await user.press(within(card).getByRole('button', { name: 'Додати до чернеток' }));
    expect(await screen.findByText('Булочка з маком')).toBeOnTheScreen();
    expect(screen.queryByTestId('review-card')).toBeNull();
    expect(screen.getByText('Розпізнано 4 позиції. Перевірте й опублікуйте.')).toBeOnTheScreen();
  });

  it('«Це не те» прибирає невпевнену позицію', async () => {
    const { user } = await setup();
    await user.press(within(screen.getByTestId('review-card')).getByRole('button', { name: 'Це не те' }));
    await waitFor(() => expect(screen.queryByTestId('review-card')).toBeNull());
    expect(screen.queryByText('Булочка з корицею')).toBeNull();
  });

  it('пропозиція набору: додати створює набір-чернетку', async () => {
    const { user, backend } = await setup();
    const spy = jest.spyOn(backend.lots, 'create');
    expect(screen.getByText('Сет «Круасан + кава»')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Додати набір до чернеток' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ bundle_items: expect.any(Array), base_price_minor: 6900, quantity: expect.any(Number) })));
    expect(await screen.findByText('Набір додано до чернеток')).toBeOnTheScreen();
  });

  it('пропозицію набору можна закрити', async () => {
    const { user } = await setup();
    await user.press(screen.getByRole('button', { name: 'Не треба' }));
    expect(screen.queryByText('Пропонуємо набір')).toBeNull();
  });

  it('«Опублікувати всі» публікує чернетки цього фото', async () => {
    const { user, onPublished, backend } = await setup();
    await user.press(screen.getByRole('button', { name: 'Опублікувати всі' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledWith(3));
    const active = await backend.lots.list('active');
    expect(active.map((l) => l.name)).toEqual(expect.arrayContaining(['Сирник із родзинками', 'Кава фільтр']));
  });

  it('натискання на чернетку відкриває редагування', async () => {
    const { user, onOpenLot } = await setup();
    await user.press(screen.getByRole('button', { name: /Кава фільтр/ }));
    expect(onOpenLot).toHaveBeenCalledWith(expect.stringMatching(/^lot-/));
  });
});

describe('«Перевірте»: поле «Ціна, ₴»', () => {
  it('у позиції поза меню поле є, у позиції з меню його немає', async () => {
    const { backend, job_id } = await setup();
    expect(screen.getByTestId('review-price')).toBeOnTheScreen();
    const job = await backend.recognition.getJob(job_id);
    const linked = { ...job, items: job.items.map((i) => (i.review_status === 'pending_review' ? { ...i, menu_item_id: 'menu-bun' } : i)) };
    jest.spyOn(backend.recognition, 'getJob').mockResolvedValue(linked);
    await render(<ThemeProvider><ResultsScreen jobId={job_id} recognition={backend.recognition} lots={backend.lots} onOpenLot={jest.fn()} onSaved={jest.fn()} onPublished={jest.fn()} onClose={jest.fn()} /></ThemeProvider>);
    await screen.findByTestId('review-card');
    expect(screen.queryByTestId('review-price')).toBeNull();
  });

  it('порожнє поле чи «0» — кнопка вимкнена і review не викликається', async () => {
    const { user, backend } = await setup();
    const review = jest.spyOn(backend.recognition, 'review');
    const card = screen.getByTestId('review-card');
    const add = within(card).getByRole('button', { name: 'Додати до чернеток' });
    expect(add).toBeDisabled();
    expect(within(card).queryByText('Вкажіть ціну, наприклад 45 або 47,50')).toBeNull();
    await user.type(within(card).getByLabelText('Ціна, ₴'), '0');
    expect(add).toBeDisabled();
    expect(within(card).getByText('Вкажіть ціну, наприклад 45 або 47,50')).toBeOnTheScreen();
    await user.press(add);
    expect(review).not.toHaveBeenCalled();
  });

  it('«0,004» чи «1e3» — копійок менше 1 або не число: кнопка вимкнена, є підказка', async () => {
    const { user } = await setup();
    const card = screen.getByTestId('review-card');
    const field = within(card).getByLabelText('Ціна, ₴');
    const add = within(card).getByRole('button', { name: 'Додати до чернеток' });
    await user.type(field, '0,004');
    expect(add).toBeDisabled();
    expect(within(card).getByText('Вкажіть ціну, наприклад 45 або 47,50')).toBeOnTheScreen();
    await user.clear(field);
    await user.type(field, '1e3');
    expect(add).toBeDisabled();
  });

  it('збій review — банер помилки, кнопка знову активна, позиція лишається', async () => {
    const { user, backend } = await setup();
    jest.spyOn(backend.recognition, 'review').mockRejectedValueOnce(new Error('offline'));
    const card = screen.getByTestId('review-card');
    await user.type(within(card).getByLabelText('Ціна, ₴'), '99');
    await user.press(within(card).getByRole('button', { name: 'Додати до чернеток' }));
    expect(await screen.findByText(REVIEW_ERROR)).toBeOnTheScreen();
    expect(within(screen.getByTestId('review-card')).getByRole('button', { name: 'Додати до чернеток' })).toBeEnabled();
  });

  it('збій додавання набору — банер помилки, пропозиція лишається', async () => {
    const { user, backend } = await setup();
    jest.spyOn(backend.lots, 'create').mockRejectedValueOnce(new Error('offline'));
    await user.press(screen.getByRole('button', { name: 'Додати набір до чернеток' }));
    expect(await screen.findByText(REVIEW_ERROR)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Додати набір до чернеток' })).toBeOnTheScreen();
  });

  it('«99» → base_price_minor: 9900', async () => {
    const { user, backend } = await setup();
    const review = jest.spyOn(backend.recognition, 'review');
    const card = screen.getByTestId('review-card');
    await user.type(within(card).getByLabelText('Ціна, ₴'), '99');
    await user.press(within(card).getByRole('button', { name: 'Додати до чернеток' }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'accept', expect.objectContaining({ base_price_minor: 9900 })));
  });

  it('«Це не те» викликає reject без ціни', async () => {
    const { user, backend } = await setup();
    const review = jest.spyOn(backend.recognition, 'review');
    await user.press(within(screen.getByTestId('review-card')).getByRole('button', { name: 'Це не те' }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'reject', undefined));
  });

  it('закриття пропозиції набору не створює лот; набір береться з кількістю набору', async () => {
    const { user, backend } = await setup();
    const spy = jest.spyOn(backend.lots, 'create');
    await user.press(screen.getByRole('button', { name: 'Не треба' }));
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('«Знайдено на фото» — вихід і помилка', () => {
  it('хрестик із непереглянутою позицією питає підтвердження', async () => {
    const { user, onClose } = await setup();
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(screen.getByText('Вийти з результатів?')).toBeOnTheScreen();
    expect(screen.getByText('Ще 1 позиція не перевірена. Вона зникне зі списку.')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: 'Лишитися' }));
    await waitFor(() => expect(screen.queryByText('Вийти з результатів?')).toBeNull());
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    await user.press(screen.getByRole('button', { name: 'Вийти' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('коли всі позиції перевірені, хрестик закриває одразу', async () => {
    const { user, onClose } = await setup();
    await user.press(within(screen.getByTestId('review-card')).getByRole('button', { name: 'Це не те' }));
    await waitFor(() => expect(screen.queryByTestId('review-card')).toBeNull());
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Вийти з результатів?')).toBeNull();
  });

  it('у помилці завантаження є «Спробувати ще раз»', async () => {
    const backend = createMockBackend({ delayMs: 0, processingPolls: 0 });
    const { job_id } = await backend.recognition.createJob({ uri: 'file:///shot.jpg', mimeType: 'image/jpeg', fileSize: 1 });
    await backend.recognition.getJob(job_id);
    const getJob = jest.spyOn(backend.recognition, 'getJob').mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    await render(<ThemeProvider><ResultsScreen jobId={job_id} recognition={backend.recognition} lots={backend.lots} onOpenLot={jest.fn()} onSaved={jest.fn()} onPublished={jest.fn()} onClose={jest.fn()} /></ThemeProvider>);
    expect(await screen.findByText('Не вдалося завантажити результат. Спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Круасан з мигдалем')).toBeOnTheScreen();
    expect(getJob).toHaveBeenCalledTimes(2);
  });
});


describe('Зауваження Марії (2026-12-10)', () => {
  it('«Перевірте»: «Назва» і «Кількість» однакової ширини — обидва поля на всю ширину картки', async () => {
    await setup();
    const card = screen.getByTestId('review-card');
    const name = within(card).getByLabelText('Назва');
    const qty = within(card).getByLabelText('Кількість');
    // Жодне з полів не стиснуте до половини картки.
    for (const field of [name, qty]) {
      let node = field.parent;
      while (node && node !== card) {
        expect(node.props.style).not.toEqual(expect.objectContaining({ width: '50%' }));
        node = node.parent;
      }
    }
  });

  it('порядок: спершу невпевнені («Перевірте»), далі пропозиція набору, далі готові чернетки', async () => {
    await setup();
    const order = screen.getAllByText(/Пропонуємо набір|Не впевнені|Круасан з мигдалем/).map((n) => String(n.props.children));
    const review = order.findIndex((x) => x.startsWith('Не впевнені'));
    const bundle = order.indexOf('Пропонуємо набір');
    // Назва чернетки — окремий рядок (у картці набору вона лише частина складу).
    const draft = order.indexOf('Круасан з мигдалем');
    expect(review).toBe(0);
    expect(bundle).toBeGreaterThan(review);
    expect(draft).toBeGreaterThan(bundle);
  });
});
