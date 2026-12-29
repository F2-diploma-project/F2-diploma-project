import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../theme';
import { AuthProvider, type StaffSession } from '../data/auth';
import { MOCK_ACCOUNTS } from '../data/mockAuth';
import Login from '../app/login';
import Index from '../app/index';
import StaffLayout from '../app/(staff)/_layout';
import TabsLayout from '../app/(staff)/(tabs)/_layout';
import TabLots from '../app/(staff)/(tabs)/lots';
import OperatorLayout from '../app/(operator)/_layout';
import OperatorTabs from '../app/(operator)/(tabs)/_layout';
import Venues from '../app/(operator)/(tabs)/venues';
import Keys from '../app/(operator)/(tabs)/keys';
import Account from '../app/(operator)/(tabs)/account';
import NewKey from '../app/(operator)/keys/new';
import NewVenue from '../app/(operator)/venue/new';
import Venue from '../app/(operator)/venue/[id]/index';
import EditVenue from '../app/(operator)/venue/[id]/edit';
import NewAdmin from '../app/(operator)/venue/[id]/admins/new';
import AdminPassword from '../app/(operator)/venue/[id]/admins/[adminId]/password';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
jest.mock('expo-camera', () => ({ useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()], CameraView: () => null }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)), getStringAsync: jest.fn(() => Promise.resolve('')) }));
jest.mock('expo-location', () => ({ reverseGeocodeAsync: jest.fn(() => Promise.resolve([])), geocodeAsync: jest.fn(() => Promise.resolve([])) }));
jest.mock('react-native-maps', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const Pass = ({ children }: { children?: unknown }) => createElement(View, null, children as never);
  return { __esModule: true, default: Pass, Marker: Pass };
});

let session: StaffSession | null = { role: 'operator', login: MOCK_ACCOUNTS.operator.login };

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
  '(operator)/_layout': OperatorLayout,
  '(operator)/(tabs)/_layout': OperatorTabs,
  '(operator)/(tabs)/venues': Venues,
  '(operator)/(tabs)/keys': Keys,
  '(operator)/(tabs)/account': Account,
  '(operator)/keys/new': NewKey,
  '(operator)/venue/new': NewVenue,
  '(operator)/venue/[id]/index': Venue,
  '(operator)/venue/[id]/edit': EditVenue,
  '(operator)/venue/[id]/admins/new': NewAdmin,
  '(operator)/venue/[id]/admins/[adminId]/password': AdminPassword,
};

const header = (name: string) => screen.findByRole('header', { name }, { timeout: 3000 });

describe('Навігація оператора платформи', () => {
  afterEach(() => {
    session = { role: 'operator', login: MOCK_ACCOUNTS.operator.login };
  });

  it('з головної — «Заклади»; екрани персоналу ведуть туди ж', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await header('Заклади')).toBeOnTheScreen();
    // Пункт нижньої навігації й вкладка «Заклади / Мережі» (PRD 7) — обидва вибрані.
    for (const tab of screen.getAllByRole('tab', { name: 'Заклади' })) expect(tab).toBeSelected();
    await renderRouter(routes, { initialUrl: '/lots' });
    expect(await header('Заклади')).toBeOnTheScreen();
  });

  it('після входу оператор потрапляє на «Заклади»', async () => {
    session = null;
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/login' });
    await user.type(await screen.findByLabelText('Логін'), MOCK_ACCOUNTS.operator.login);
    await user.type(screen.getByLabelText('Пароль'), MOCK_ACCOUNTS.operator.password);
    await user.press(screen.getByRole('button', { name: 'Увійти' }));
    expect(await header('Заклади')).toBeOnTheScreen();
  });

  it('касир на екрани оператора не потрапляє', async () => {
    session = { role: 'cashier', login: 'cashier.olena' };
    await renderRouter(routes, { initialUrl: '/venues' });
    expect(await header('Лоти')).toBeOnTheScreen();
  });

  it('без входу — екран входу', async () => {
    session = null;
    await renderRouter(routes, { initialUrl: '/venues' });
    expect(await header('Вхід для персоналу')).toBeOnTheScreen();
  });

  it('вкладки: «Ключі» → «Новий ключ» і назад; «Профіль» → «Вийти»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/venues' });
    await user.press(await screen.findByRole('tab', { name: 'Ключі' }));
    expect(await header('Ключі')).toBeOnTheScreen();
    await user.press(await screen.findByRole('button', { name: 'Новий ключ' }));
    expect(await header('Новий ключ')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(await header('Ключі')).toBeOnTheScreen();
    await user.press(screen.getByRole('tab', { name: 'Профіль' }));
    expect(await screen.findByText('Оператор платформи')).toBeOnTheScreen();
    await user.press(screen.getByRole('tab', { name: 'Темна' }));
    await user.press(screen.getByRole('button', { name: 'Вийти' }));
    expect(await header('Вхід для персоналу')).toBeOnTheScreen();
  });

  it('«Заклади» → «Додати заклад» → «Новий заклад»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/venues' });
    await user.press(await screen.findByRole('button', { name: 'Додати заклад' }));
    expect(await header('Новий заклад')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Закрити' }));
    expect(await header('Заклади')).toBeOnTheScreen();
  });

  it('картка закладу: «Змінити заклад», «Додати адміністратора», «Скинути пароль»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/venues' });
    await user.press(await screen.findByRole('tab', { name: 'Список' }));
    await user.press(await screen.findByRole('button', { name: 'Пекарня «Жито», Активний' }));
    expect(await header('Пекарня «Жито»')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Змінити заклад' }));
    expect(await header('Змінити заклад')).toBeOnTheScreen();
    await user.press(await screen.findByRole('button', { name: 'Зберегти' }));
    expect(await header('Пекарня «Жито»')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Додати адміністратора' }));
    expect(await header('Новий адміністратор')).toBeOnTheScreen();
    await user.type(screen.getByLabelText("Імʼя"), 'Ганна Шевчук');
    await user.type(screen.getByLabelText('Логін'), 'admin.maria');
    await user.type(screen.getByLabelText('Тимчасовий пароль'), 'hanna-secret-pass');
    await user.press(screen.getByRole('button', { name: 'Додати адміністратора' }));
    expect(await screen.findByText('Цей логін уже зайнятий. Вигадайте інший.', {}, { timeout: 3000 })).toBeOnTheScreen();
    await user.clear(screen.getByLabelText('Логін'));
    await user.type(screen.getByLabelText('Логін'), 'admin.hanna');
    await user.press(screen.getByRole('button', { name: 'Додати адміністратора' }));
    expect(await screen.findByText('Ганна Шевчук', {}, { timeout: 3000 })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Скинути пароль: Марія Гнатюк' }));
    expect(await header('Новий пароль')).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Новий пароль'), 'zhyto-nove-2026');
    await user.type(screen.getByLabelText('Повторіть пароль'), 'zhyto-nove-2026');
    await user.press(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await header('Пекарня «Жито»')).toBeOnTheScreen();
  });
});
