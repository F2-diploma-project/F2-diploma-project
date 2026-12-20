import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import type { ReactElement } from 'react';
import { createMockPlatformService } from '../../../data/mockPlatform';
import { PlatformError } from '../../../data/platform';
import { ThemeProvider } from '../../../theme';
import { ApiKeysScreen } from '../ApiKeysScreen';
import { AdminPasswordScreen } from '../AdminPasswordScreen';
import { EditVenueScreen } from '../EditVenueScreen';
import { NewApiKeyScreen } from '../NewApiKeyScreen';
import { NewVenueScreen } from '../NewVenueScreen';
import { VenueDetailScreen } from '../VenueDetailScreen';
import { VenuesScreen } from '../VenuesScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)), getStringAsync: jest.fn(() => Promise.resolve('')) }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })) }));
jest.mock('expo-location', () => ({
  reverseGeocodeAsync: jest.fn(() => Promise.resolve([{ street: 'вул. Хрещатик', streetNumber: '22', city: 'Київ', timezone: 'Europe/Kyiv' }])),
  geocodeAsync: jest.fn(() => Promise.resolve([{ latitude: 50.45, longitude: 30.52 }])),
}));
jest.mock('react-native-maps', () => {
  const { View, Pressable } = jest.requireActual<typeof import('react-native')>('react-native');
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const MapView = ({ children, onPress, testID }: { children?: unknown; onPress?: (e: unknown) => void; testID?: string }) =>
    createElement(Pressable, { testID: testID ?? 'map', onPress: () => onPress?.({ nativeEvent: { coordinate: { latitude: 50.4501, longitude: 30.5234 } } }) }, children as never);
  const Marker = ({ children, onPress, accessibilityLabel }: { children?: unknown; onPress?: () => void; accessibilityLabel?: string }) =>
    createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel, onPress }, createElement(View, null, children as never));
  return { __esModule: true, default: MapView, Marker };
});

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const service = (opts: Parameters<typeof createMockPlatformService>[0] = {}) => createMockPlatformService({ delayMs: 0, ...opts });

describe('Заклади', () => {
  it('список: назва, адреса, працівники й лоти, стан текстом; «Додати заклад»', async () => {
    const onAdd = jest.fn();
    const user = userEvent.setup();
    await wrap(<VenuesScreen service={service()} onAdd={onAdd} onOpen={jest.fn()} />);
    await user.press(await screen.findByRole('tab', { name: 'Список' }));
    expect(await screen.findByText('Пекарня «Жито»')).toBeOnTheScreen();
    expect(screen.getByText('вул. Хрещатик, 1, Київ')).toBeOnTheScreen();
    expect(screen.getByText('3 працівники · 5 активних лотів')).toBeOnTheScreen();
    expect(screen.getByText('4 працівники · лоти приховано')).toBeOnTheScreen();
    expect(screen.getAllByText('Активний')).toHaveLength(2);
    expect(screen.getByText('Призупинено')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Додати заклад' }));
    expect(onAdd).toHaveBeenCalled();
  });

  it('мапа: точка закладу відкриває картку з лотами й «Відкрити»', async () => {
    const onOpen = jest.fn();
    const user = userEvent.setup();
    await wrap(<VenuesScreen service={service()} onAdd={jest.fn()} onOpen={onOpen} />);
    await user.press(await screen.findByRole('button', { name: 'Кав’ярня «Зерно», Активний' }));
    expect(screen.getByText('2 активні лоти')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Відкрити' }));
    expect(onOpen).toHaveBeenCalledWith('venue-zerno');
  });

  it('порожньо — пояснення й дія під ним', async () => {
    await wrap(<VenuesScreen service={service({ empty: true })} onAdd={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('Закладів ще немає')).toBeOnTheScreen();
  });

  it('збій — повідомлення з повтором', async () => {
    await wrap(<VenuesScreen service={service({ fail: true })} onAdd={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByText('Не вдалося завантажити заклади')).toBeOnTheScreen();
  });
});

describe('Новий заклад', () => {
  it('крок 1 без точки не пускає далі; точка підставляє адресу', async () => {
    const user = userEvent.setup();
    await wrap(<NewVenueScreen service={service()} onClose={jest.fn()} onCreated={jest.fn()} />);
    expect(screen.getByText('Крок 1 з 2 · Заклад')).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Назва закладу'), 'Пекарня «Колосок»');
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Позначте заклад на мапі')).toBeOnTheScreen();

    await act(async () => fireEvent.press(screen.getByTestId('venue-map')));
    await waitFor(() => expect(screen.getByLabelText('Адреса')).toHaveDisplayValue('вул. Хрещатик, 22, Київ'));
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 з 2 · Перший адміністратор')).toBeOnTheScreen();
  });

  it('крок 2: зайнятий логін — помилка під полем; успіх — новий заклад', async () => {
    const svc = service();
    const onCreated = jest.fn();
    const user = userEvent.setup();
    await wrap(<NewVenueScreen service={svc} onClose={jest.fn()} onCreated={onCreated} />);
    await user.type(screen.getByLabelText('Назва закладу'), 'Пекарня «Колосок»');
    await act(async () => fireEvent.press(screen.getByTestId('venue-map')));
    await waitFor(() => expect(screen.getByLabelText('Адреса')).toHaveDisplayValue('вул. Хрещатик, 22, Київ'));
    await user.press(screen.getByRole('button', { name: 'Далі' }));

    await user.type(screen.getByLabelText("Ім'я"), 'Ганна Шевчук');
    await user.type(screen.getByLabelText('Логін'), 'admin.maria');
    await user.type(screen.getByLabelText('Тимчасовий пароль'), 'kolosok-secret-1');
    await user.press(screen.getByRole('button', { name: 'Створити заклад' }));
    expect(await screen.findByText('Цей логін уже зайнятий')).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Логін'));
    await user.type(screen.getByLabelText('Логін'), 'admin.hanna');
    await user.press(screen.getByRole('button', { name: 'Створити заклад' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.stringMatching(/^venue-new-/)));
    expect((await svc.listVenues())[0]).toMatchObject({ name: 'Пекарня «Колосок»', timezone: 'Europe/Kyiv', latitude: 50.4501 });
  });
});

describe('Заклад', () => {
  it('призупинення — після підтвердження; потім банер і «Відновити заклад»', async () => {
    const user = userEvent.setup();
    await wrap(<VenueDetailScreen service={service()} venueId="venue-zhyto" onBack={jest.fn()} onEdit={jest.fn()} onAddAdmin={jest.fn()} onResetPassword={jest.fn()} />);
    expect(await screen.findByText('Марія Гнатюк')).toBeOnTheScreen();
    expect(screen.getByText('5 активних лотів')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Призупинити заклад' }));
    expect(screen.getByText('Призупинити заклад?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Призупинити' }));
    expect(await screen.findByText('Заклад призупинено. Працівники не можуть увійти, лоти приховано від покупців.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Відновити заклад' })).toBeOnTheScreen();
  });

  it('«Скинути пароль» веде на екран нового пароля для цього адміністратора', async () => {
    const onResetPassword = jest.fn();
    const user = userEvent.setup();
    await wrap(<VenueDetailScreen service={service()} venueId="venue-zhyto" onBack={jest.fn()} onEdit={jest.fn()} onAddAdmin={jest.fn()} onResetPassword={onResetPassword} />);
    await user.press(await screen.findByRole('button', { name: 'Скинути пароль: Тарас Бойко' }));
    expect(onResetPassword).toHaveBeenCalledWith('adm-taras', 'Тарас Бойко');
  });
});

describe('Змінити заклад', () => {
  it('зберігає зміни з версією; конфлікт — пояснення', async () => {
    const svc = service();
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<EditVenueScreen service={svc} venueId="venue-zhyto" onClose={jest.fn()} onSaved={onSaved} />);
    const name = await screen.findByLabelText('Назва закладу');
    await user.clear(name);
    await user.type(name, 'Пекарня «Жито» на Подолі');
    jest.spyOn(svc, 'updateVenue').mockRejectedValueOnce(new PlatformError('VERSION_CONFLICT'));
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Заклад щойно змінили. Перевірте дані й збережіть ще раз.')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await svc.getVenue('venue-zhyto')).name).toBe('Пекарня «Жито» на Подолі');
  });
});

describe('Новий пароль адміністратора', () => {
  it('паролі мають збігатися; успіх закриває екран', async () => {
    const onDone = jest.fn();
    const user = userEvent.setup();
    await wrap(<AdminPasswordScreen service={service()} venueId="venue-zhyto" adminId="adm-maria" adminName="Марія Гнатюк" onClose={jest.fn()} onDone={onDone} />);
    expect(screen.getByText(/Марія Гнатюк вийде з усіх пристроїв/)).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Новий пароль'), 'zhyto-nove-2026');
    await user.type(screen.getByLabelText('Повторіть пароль'), 'zhyto-nove-2027');
    await user.press(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(screen.getByText('Паролі не збігаються')).toBeOnTheScreen();
    await user.clear(screen.getByLabelText('Повторіть пароль'));
    await user.type(screen.getByLabelText('Повторіть пароль'), 'zhyto-nove-2026');
    await user.press(screen.getByRole('button', { name: 'Зберегти пароль' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});

describe('Ключі', () => {
  it('відкликання — після підтвердження', async () => {
    const user = userEvent.setup();
    await wrap(<ApiKeysScreen service={service()} onAdd={jest.fn()} />);
    expect(await screen.findByText('Робочий сервер')).toBeOnTheScreen();
    expect(screen.getByText('Створено 15 грудня 2026')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Відкликати: Робочий сервер' }));
    expect(screen.getByText('Відкликати ключ?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Відкликати' }));
    await waitFor(() => expect(screen.getAllByText('Відкликано')).toHaveLength(2));
  });

  it('новий ключ показується один раз і копіюється', async () => {
    const user = userEvent.setup();
    await wrap(<NewApiKeyScreen service={service()} onClose={jest.fn()} onDone={jest.fn()} />);
    await user.type(screen.getByLabelText('Назва'), 'Робочий сервер 2');
    await user.press(screen.getByRole('button', { name: 'Створити ключ' }));
    expect(await screen.findByText('Ключ створено')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Скопіювати ключ' }));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(expect.stringMatching(/^b2c_/));
    expect(await screen.findByText('Ключ скопійовано')).toBeOnTheScreen();
  });

  it('третій ключ — пояснення ліміту', async () => {
    const svc = service();
    jest.spyOn(svc, 'createApiKey').mockRejectedValueOnce(new PlatformError('API_KEY_LIMIT_REACHED'));
    const user = userEvent.setup();
    await wrap(<NewApiKeyScreen service={svc} onClose={jest.fn()} onDone={jest.fn()} />);
    await user.type(screen.getByLabelText('Назва'), 'Третій');
    await user.press(screen.getByRole('button', { name: 'Створити ключ' }));
    expect(await screen.findByText('Уже діють два ключі. Відкличте один, щоб створити новий.')).toBeOnTheScreen();
  });
});
