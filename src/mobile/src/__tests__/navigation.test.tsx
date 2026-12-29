import { Slot, router } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { act, userEvent, within } from '@testing-library/react-native';
import { ThemeProvider } from '../theme';
import { AuthProvider } from '../data/auth';
import { MOCK_ACCOUNTS } from '../data/mockAuth';
import Login from '../app/login';
import StaffLayout from '../app/(staff)/_layout';
import TabsLayout from '../app/(staff)/(tabs)/_layout';
import TabLots from '../app/(staff)/(tabs)/lots';
import TabPickup from '../app/(staff)/(tabs)/pickup';
import TabProfile from '../app/(staff)/(tabs)/profile';
import TabMenu from '../app/(staff)/(tabs)/menu';
import TabAnalytics from '../app/(staff)/(tabs)/analytics';
import TabMore from '../app/(staff)/(tabs)/more';
import MenuItemRoute from '../app/(staff)/menu/[id]';
import PosRoute from '../app/(staff)/pos';
import SnapCamera from '../app/(staff)/snap/camera';
import LotEditor from '../app/(staff)/lot/[id]';
import RedeemCode from '../app/(staff)/redeem/code';
import RedeemOrder from '../app/(staff)/redeem/order';
import RedeemDone from '../app/(staff)/redeem/done';
import SettingsNotifications from '../app/(staff)/settings/notifications';
import SettingsHelp from '../app/(staff)/settings/help';
import Index from '../app/index';
import SnapResults from '../app/(staff)/snap/results/[jobId]';
import SnapRecognize from '../app/(staff)/snap/[jobId]';
import ThemeScreen from '../app/dev/theme';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
  CameraView: () => null,
}));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

let session: { role: 'cashier' | 'admin'; login: string } | null = { role: 'cashier', login: 'cashier.olena' };

const routes = {
  _layout: () => (
    <ThemeProvider>
      <AuthProvider initialSession={session}>
        <Slot />
      </AuthProvider>
    </ThemeProvider>
  ),
  login: Login,
  index: Index,
  '(staff)/_layout': StaffLayout,
  '(staff)/(tabs)/_layout': TabsLayout,
  '(staff)/(tabs)/lots': TabLots,
  '(staff)/(tabs)/pickup': TabPickup,
  '(staff)/(tabs)/profile': TabProfile,
  '(staff)/(tabs)/menu': TabMenu,
  '(staff)/(tabs)/analytics': TabAnalytics,
  '(staff)/(tabs)/more': TabMore,
  '(staff)/menu/[id]': MenuItemRoute,
  '(staff)/pos': PosRoute,
  '(staff)/snap/camera': SnapCamera,
  '(staff)/snap/[jobId]': SnapRecognize,
  '(staff)/snap/results/[jobId]': SnapResults,
  'dev/theme': ThemeScreen,
  '(staff)/lot/[id]': LotEditor,
  '(staff)/redeem/code': RedeemCode,
  '(staff)/redeem/order': RedeemOrder,
  '(staff)/redeem/done': RedeemDone,
  '(staff)/settings/notifications': SettingsNotifications,
  '(staff)/settings/help': SettingsHelp,
};

describe('Вхід і ролі', () => {
  afterEach(() => { session = { role: 'cashier', login: 'cashier.olena' }; });

  it('без входу головна веде на екран входу', async () => {
    session = null;
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByRole('header', { name: 'Вхід для персоналу' })).toBeOnTheScreen();
  });

  it('без входу екрани касира недоступні', async () => {
    session = null;
    await renderRouter(routes, { initialUrl: '/lots' });
    expect(await screen.findByRole('header', { name: 'Вхід для персоналу' })).toBeOnTheScreen();
  });

  it('після входу касир потрапляє на «Лоти»', async () => {
    session = null;
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/login' });
    await user.type(await screen.findByLabelText('Логін'), MOCK_ACCOUNTS.cashier.login);
    await user.type(screen.getByLabelText('Пароль'), MOCK_ACCOUNTS.cashier.password);
    await user.press(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByRole('header', { name: 'Лоти' }, { timeout: 3000 })).toBeOnTheScreen();
  });
});

describe('Навігація касира', () => {
  it('з головної відкриває «Лоти» з нижньою навігацією', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByRole('header', { name: 'Лоти' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Лоти' })).toBeSelected();
  });

  it('перехід на «Видачу» через нижню навігацію', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots' });
    await user.press(await screen.findByRole('tab', { name: 'Видача' }));
    expect(await screen.findByRole('header', { name: 'Видача' })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Видача' })).toBeSelected();
  });

  it('«Сфотографувати вітрину» відкриває камеру Snap & Sell', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots' });
    await user.press(await screen.findByRole('button', { name: 'Сфотографувати вітрину' }));
    expect(await screen.findByText('Snap & Sell · фото вітрини')).toBeOnTheScreen();
  });

  it('кнопка камери є на всіх вкладках касира і відкриває камеру', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots' });
    expect(await screen.findByRole('button', { name: 'Сфотографувати вітрину' })).toBeOnTheScreen();
    await user.press(screen.getByRole('tab', { name: 'Видача' }));
    await screen.findByRole('header', { name: 'Видача' });
    expect(screen.getByRole('button', { name: 'Сфотографувати вітрину' })).toBeOnTheScreen();
    await user.press(screen.getByRole('tab', { name: 'Профіль' }));
    await screen.findByRole('header', { name: 'Профіль' });
    await user.press(screen.getByRole('button', { name: 'Сфотографувати вітрину' }));
    expect(await screen.findByText('Snap & Sell · фото вітрини')).toBeOnTheScreen();
  });

  it('чернетка відкривається для редагування з вкладки «Чернетки»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots?tab=draft' });
    await user.press(await screen.findByRole('button', { name: /Сирник із родзинками/ }, { timeout: 3000 }));
    expect(await screen.findByRole('header', { name: 'Чернетка лота' })).toBeOnTheScreen();
  });
});

describe('Видача замовлення', () => {
  it('код вручну → замовлення → «Видати» → «Видано» → назад до сканера', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/pickup' });
    await user.press(await screen.findByRole('button', { name: 'Ввести код вручну' }));
    await user.type(await screen.findByLabelText('Код замовлення'), 'k7q4m2');
    expect(await screen.findByText('Код K7Q-4M2', {}, { timeout: 3000 })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Видати замовлення' }));
    expect(await screen.findByText('Видано', {}, { timeout: 3000 })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Сканувати наступне' }));
    expect(await screen.findByRole('header', { name: 'Видача' })).toBeOnTheScreen();
  });
});

describe('Профіль', () => {
  it('профіль → сповіщення → назад → допомога → назад → «Вийти» веде на вхід', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByText('Олена Коваль', {}, { timeout: 3000 })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /^Сповіщення/ }));
    expect(await screen.findByRole('header', { name: 'Сповіщення' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    await user.press(await screen.findByRole('button', { name: /^Допомога/ }));
    expect(await screen.findByText('Як видати замовлення')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    await user.press(await screen.findByRole('button', { name: 'Вийти' }));
    // П21: вихід — після підтвердження в діалозі
    await user.press(within(await screen.findByTestId('sign-out-dialog')).getByRole('button', { name: 'Вийти' }));
    expect(await screen.findByRole('header', { name: 'Вхід для персоналу' })).toBeOnTheScreen();
  });
});

describe('Навігація адміністратора', () => {
  beforeEach(() => { session = { role: 'admin', login: 'admin.maria' }; });
  afterEach(() => { session = { role: 'cashier', login: 'cashier.olena' }; });

  it('після входу адміністратор бачить 5 пунктів навігації', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByRole('header', { name: 'Лоти' })).toBeOnTheScreen();
    for (const name of ['Лоти', 'Видача', 'Меню', 'Аналітика', 'Ще']) expect(screen.getByRole('tab', { name })).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: 'Профіль' })).toBeNull();
    expect(screen.getByTestId('camera-fab-above')).toBeOnTheScreen();
  });

  it('«Меню» → позиція меню → «Назад»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots' });
    await user.press(await screen.findByRole('tab', { name: 'Меню' }));
    expect(screen.getByRole('tab', { name: 'Меню' })).toBeSelected();
    await user.press(await screen.findByRole('button', { name: /^Круасан з мигдалем/ }, { timeout: 3000 }));
    expect(await screen.findByRole('header', { name: 'Позиція меню' })).toBeOnTheScreen();
    expect(await screen.findByText('З каси Poster', {}, { timeout: 3000 })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('header', { name: 'Меню' })).toBeOnTheScreen();
  });

  it('«Аналітика» і «Ще» (налаштування)', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots' });
    await user.press(await screen.findByRole('tab', { name: 'Аналітика' }));
    expect(await screen.findByRole('header', { name: 'Аналітика' })).toBeOnTheScreen();
    await user.press(screen.getByRole('tab', { name: 'Ще' }));
    expect(await screen.findByRole('header', { name: 'Налаштування' })).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: /^Каса/ }, { timeout: 3000 })).toBeOnTheScreen();
  });

  it('кнопка камери на вкладках адміністратора відкриває камеру', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/analytics' });
    await user.press(await screen.findByRole('button', { name: 'Сфотографувати вітрину' }));
    expect(await screen.findByText('Snap & Sell · фото вітрини')).toBeOnTheScreen();
  });

  it('сповіщення адміністратора мають третій перемикач', async () => {
    await renderRouter(routes, { initialUrl: '/settings/notifications' });
    expect(await screen.findByRole('switch', { name: /^Помилки імпорту з каси/ })).toBeOnTheScreen();
  });

  it('«Профіль» касира для адміністратора веде на «Налаштування»', async () => {
    await renderRouter(routes, { initialUrl: '/profile' });
    expect(await screen.findByRole('header', { name: 'Налаштування' })).toBeOnTheScreen();
  });

  it('касир не відкриває екрани адміністратора', async () => {
    session = { role: 'cashier', login: 'cashier.olena' };
    await renderRouter(routes, { initialUrl: '/menu' });
    expect(await screen.findByRole('header', { name: 'Лоти' })).toBeOnTheScreen();
    expect(screen.queryByRole('tab', { name: 'Меню' })).toBeNull();
  });
});

describe('Історія екранів після збереження й публікації', () => {
  const openResults = async (user: ReturnType<typeof userEvent.setup>) => {
    await renderRouter(routes, { initialUrl: '/lots' });
    await user.press(await screen.findByRole('button', { name: 'Сфотографувати вітрину' }));
    await user.press(await screen.findByRole('button', { name: 'Тестове фото вітрини (розробка)' }));
    await screen.findByRole('header', { name: 'Знайдено на фото' }, { timeout: 15000 });
  };

  it('лот → «Опублікувати» повертає на наявні «Лоти», без зайвих екранів позаду', async () => {
    const user = userEvent.setup();
    await openResults(user);
    await user.press(await screen.findByRole('button', { name: /Сирник із родзинками/ }, { timeout: 5000 }));
    await user.press(await screen.findByRole('button', { name: 'Опублікувати' }, { timeout: 5000 }));
    expect(await screen.findByRole('header', { name: 'Лоти' }, { timeout: 5000 })).toBeOnTheScreen();
    expect(screen).toHavePathname('/lots');
    expect(router.canGoBack()).toBe(false);
  }, 30000);

  it('«Зберегти» у «Знайдено на фото» повертає на наявні «Лоти», без зайвих екранів позаду', async () => {
    const user = userEvent.setup();
    await openResults(user);
    await user.press(await screen.findByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByRole('header', { name: 'Лоти' }, { timeout: 5000 })).toBeOnTheScreen();
    expect(router.canGoBack()).toBe(false);
  }, 30000);
});

describe('Службова сторінка теми', () => {
  it('має кнопку «Назад»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/lots' });
    await screen.findByRole('header', { name: 'Лоти' });
    await act(async () => router.push('/dev/theme'));
    await user.press(await screen.findByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('header', { name: 'Лоти' })).toBeOnTheScreen();
  });
});
