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
import { VENUE_PHOTO_FAILED_TEXT, VenueDetailScreen } from '../VenueDetailScreen';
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
    await user.press(await screen.findByRole('button', { name: 'Кавʼярня «Зерно», Активний' }));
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

    await user.type(screen.getByLabelText("Імʼя"), 'Ганна Шевчук');
    await user.type(screen.getByLabelText('Логін'), 'admin.maria');
    await user.type(screen.getByLabelText('Тимчасовий пароль'), 'kolosok-secret-1');
    await user.press(screen.getByRole('button', { name: 'Створити заклад' }));
    expect(await screen.findByText('Цей логін уже зайнятий. Вигадайте інший.')).toBeOnTheScreen();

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

  const detail = (svc = service(), venueId = 'venue-zhyto') =>
    wrap(<VenueDetailScreen service={svc} venueId={venueId} onBack={jest.fn()} onEdit={jest.fn()} onAddAdmin={jest.fn()} onResetPassword={jest.fn()} />);

  it('«Вимкнути» адміністратора — після підтвердження; потім стан «Вимкнений» і «Увімкнути»', async () => {
    const user = userEvent.setup();
    const svc = service();
    const spy = jest.spyOn(svc, 'setAdminActive');
    await detail(svc);
    await user.press(await screen.findByRole('button', { name: 'Вимкнути: Тарас Бойко' }));
    expect(screen.getByText('Вимкнути адміністратора?')).toBeOnTheScreen();
    expect(screen.getByText(/Тарас Бойко не зможе увійти в застосунок/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Вимкнути' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('venue-zhyto', 'adm-taras', false));
    expect(await screen.findByRole('button', { name: 'Увімкнути: Тарас Бойко' })).toBeOnTheScreen();
    expect(screen.getByText('Вимкнений')).toBeOnTheScreen();
    // Пароль вимкненого не скидають; останнього активного не вимикають — дії немає.
    expect(screen.queryByRole('button', { name: 'Скинути пароль: Тарас Бойко' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Вимкнути: Марія Гнатюк' })).toBeNull();
  });

  it('«Скасувати» лишає адміністратора активним', async () => {
    const user = userEvent.setup();
    const svc = service();
    const spy = jest.spyOn(svc, 'setAdminActive');
    await detail(svc);
    await user.press(await screen.findByRole('button', { name: 'Вимкнути: Тарас Бойко' }));
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Вимкнути: Тарас Бойко' })).toBeOnTheScreen();
  });

  it('«Увімкнути» — одразу, без діалогу', async () => {
    const user = userEvent.setup();
    const svc = service();
    await svc.setAdminActive('venue-zhyto', 'adm-taras', false);
    await detail(svc);
    await user.press(await screen.findByRole('button', { name: 'Увімкнути: Тарас Бойко' }));
    expect(await screen.findByRole('button', { name: 'Вимкнути: Тарас Бойко' })).toBeOnTheScreen();
    expect(screen.queryByText('Вимкнути адміністратора?')).toBeNull();
  });

  it('єдиного активного адміністратора вимкнути не можна — дії немає', async () => {
    await detail(service(), 'venue-zerno');
    expect(await screen.findByText('Іван Дорош')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Вимкнути: Іван Дорош' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Скинути пароль: Іван Дорош' })).toBeOnTheScreen();
  });

  it('відмова сервера чи збій звʼязку — пояснення в банері', async () => {
    const user = userEvent.setup();
    const svc = service();
    jest.spyOn(svc, 'setAdminActive')
      .mockRejectedValueOnce(new PlatformError('LAST_ACTIVE_ADMIN'))
      .mockRejectedValueOnce(new PlatformError('NETWORK'));
    await detail(svc);
    await user.press(await screen.findByRole('button', { name: 'Вимкнути: Тарас Бойко' }));
    await user.press(screen.getByRole('button', { name: 'Вимкнути' }));
    expect(await screen.findByText('Це останній активний адміністратор закладу. Спершу додайте або увімкніть іншого.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Вимкнути: Тарас Бойко' }));
    await user.press(screen.getByRole('button', { name: 'Вимкнути' }));
    expect(await screen.findByText('Не вдалося вимкнути адміністратора. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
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
    expect(screen.getByText('Паролі не збігаються. Введіть той самий пароль ще раз.')).toBeOnTheScreen();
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

describe('Оператор: збої й додаткові дії', () => {
  const picker = jest.requireMock<{ launchImageLibraryAsync: jest.Mock }>('expo-image-picker').launchImageLibraryAsync;
  const location = jest.requireMock<{ geocodeAsync: jest.Mock }>('expo-location');

  it('список: збій → повтор; перемикання на список і назад', async () => {
    const svc = service();
    const list = jest.spyOn(svc, 'listVenues').mockRejectedValueOnce(new PlatformError('NETWORK'));
    const user = userEvent.setup();
    await wrap(<VenuesScreen service={svc} onAdd={jest.fn()} onOpen={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    await user.press(await screen.findByRole('tab', { name: 'Список' }));
    await user.press(screen.getByRole('tab', { name: 'Мапа' }));
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('картка закладу: збій завантаження з повтором; збій призупинення; зміна й новий адміністратор', async () => {
    const svc = service();
    jest.spyOn(svc, 'getVenue').mockRejectedValueOnce(new PlatformError('NETWORK'));
    jest.spyOn(svc, 'setSuspended').mockRejectedValueOnce(new PlatformError('NETWORK'));
    const onEdit = jest.fn();
    const onAddAdmin = jest.fn();
    const user = userEvent.setup();
    await wrap(<VenueDetailScreen service={svc} venueId="venue-smak" onBack={jest.fn()} onEdit={onEdit} onAddAdmin={onAddAdmin} onResetPassword={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Лоти приховано від покупців')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Відновити заклад' }));
    expect(screen.getByText('Відновити заклад?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Відновити' }));
    expect(await screen.findByText('Не вдалося відновити заклад. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Змінити заклад' }));
    await user.press(screen.getByRole('button', { name: 'Додати адміністратора' }));
    expect(onEdit).toHaveBeenCalled();
    expect(onAddAdmin).toHaveBeenCalled();
  });

  it('призупинення можна скасувати; збій призупинення пояснюється', async () => {
    const svc = service();
    jest.spyOn(svc, 'setSuspended').mockRejectedValueOnce(new PlatformError('NETWORK'));
    const user = userEvent.setup();
    await wrap(<VenueDetailScreen service={svc} venueId="venue-zhyto" onBack={jest.fn()} onEdit={jest.fn()} onAddAdmin={jest.fn()} onResetPassword={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: 'Призупинити заклад' }));
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    await user.press(screen.getByRole('button', { name: 'Призупинити заклад' }));
    await user.press(screen.getByRole('button', { name: 'Призупинити' }));
    expect(await screen.findByText('Не вдалося призупинити заклад. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
  });

  it('новий заклад: фото з галереї зберігається після створення; збій звʼязку; назад на крок 1', async () => {
    const svc = service();
    const setPhoto = jest.spyOn(svc, 'setVenuePhoto');
    jest.spyOn(svc, 'createVenue').mockRejectedValueOnce(new PlatformError('NETWORK'));
    picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///venue.jpg', mimeType: 'image/png' }] });
    const user = userEvent.setup();
    await wrap(<NewVenueScreen service={svc} onClose={jest.fn()} onCreated={jest.fn()} />);
    await user.press(screen.getByRole('button', { name: 'Додати фото' }));
    expect(await screen.findByRole('button', { name: 'Змінити фото' })).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Назва закладу'), 'Колосок');
    await act(async () => fireEvent.press(screen.getByTestId('venue-map')));
    await waitFor(() => expect(screen.getByLabelText('Адреса')).toHaveDisplayValue('вул. Хрещатик, 22, Київ'));
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    await user.press(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Крок 1 з 2 · Заклад')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    await user.type(screen.getByLabelText("Імʼя"), 'Ганна');
    await user.type(screen.getByLabelText('Логін'), 'admin.hanna');
    await user.type(screen.getByLabelText('Тимчасовий пароль'), 'kolosok-secret-1');
    await user.press(screen.getByRole('button', { name: 'Показати пароль' }));
    await user.press(screen.getByRole('button', { name: 'Створити заклад' }));
    expect(await screen.findByText('Не вдалося створити заклад. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Створити заклад' }));
    await waitFor(() => expect(setPhoto).toHaveBeenCalledWith(expect.stringMatching(/^venue-new-/), { uri: 'file:///venue.jpg', mimeType: 'image/png' }));
  });

  it('новий заклад: фото не завантажилося — картка закладу дізнається про це, а не мовчить', async () => {
    const svc = service();
    jest.spyOn(svc, 'setVenuePhoto').mockRejectedValueOnce(new PlatformError('NETWORK'));
    picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///venue.jpg', mimeType: 'image/png' }] });
    const onCreated = jest.fn();
    const user = userEvent.setup();
    await wrap(<NewVenueScreen service={svc} onClose={jest.fn()} onCreated={onCreated} />);
    await user.press(screen.getByRole('button', { name: 'Додати фото' }));
    expect(await screen.findByRole('button', { name: 'Змінити фото' })).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Назва закладу'), 'Колосок');
    await act(async () => fireEvent.press(screen.getByTestId('venue-map')));
    await waitFor(() => expect(screen.getByLabelText('Адреса')).toHaveDisplayValue('вул. Хрещатик, 22, Київ'));
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    await user.type(screen.getByLabelText("Імʼя"), 'Ганна');
    await user.type(screen.getByLabelText('Логін'), 'admin.hanna');
    await user.type(screen.getByLabelText('Тимчасовий пароль'), 'kolosok-secret-1');
    await user.press(screen.getByRole('button', { name: 'Створити заклад' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.stringMatching(/^venue-new-/), { photoFailed: true }));
  });

  it('картка закладу після невдалого фото пояснює, що його можна додати знову', async () => {
    await wrap(<VenueDetailScreen service={service()} venueId="venue-zhyto" photoFailed onBack={jest.fn()} onEdit={jest.fn()} onAddAdmin={jest.fn()} onResetPassword={jest.fn()} />);
    expect(await screen.findByText(VENUE_PHOTO_FAILED_TEXT)).toBeOnTheScreen();
    expect(VENUE_PHOTO_FAILED_TEXT).toBe('Заклад створено, але фото не завантажилося. Додайте його ще раз через „Змінити заклад“.');
  });

  it('введена адреса переносить точку', async () => {
    location.geocodeAsync.mockResolvedValueOnce([{ latitude: 49.84, longitude: 24.03 }]);
    const user = userEvent.setup();
    await wrap(<NewVenueScreen service={service()} onClose={jest.fn()} onCreated={jest.fn()} />);
    await user.type(screen.getByLabelText('Назва закладу'), 'Зерно');
    await user.type(screen.getByLabelText('Адреса'), 'Львів');
    fireEvent(screen.getByLabelText('Адреса'), 'endEditing');
    await waitFor(() => expect(location.geocodeAsync).toHaveBeenCalledWith('Львів'));
    await user.press(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByText('Крок 2 з 2 · Перший адміністратор')).toBeOnTheScreen();
  });

  it('зміна закладу: пояс зі списку, фото, непідходяще фото, без змін — просто закрити', async () => {
    const svc = service();
    const update = jest.spyOn(svc, 'updateVenue');
    const onSaved = jest.fn();
    const user = userEvent.setup();
    await wrap(<EditVenueScreen service={svc} venueId="venue-zhyto" onClose={jest.fn()} onSaved={onSaved} />);
    await user.press(await screen.findByRole('button', { name: 'Зберегти' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();

    picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///new.jpg' }] });
    jest.spyOn(svc, 'setVenuePhoto').mockRejectedValueOnce(new PlatformError('INVALID_IMAGE'));
    await user.press(screen.getByRole('button', { name: 'Змінити фото' }));
    expect(await screen.findByText('Це фото не підходить. Оберіть JPEG чи PNG до 10 МБ.')).toBeOnTheScreen();
    picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///new.jpg' }] });
    jest.spyOn(svc, 'setVenuePhoto').mockRejectedValueOnce(new PlatformError('NETWORK'));
    await user.press(screen.getByRole('button', { name: 'Змінити фото' }));
    expect(await screen.findByText('Не вдалося зберегти фото. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///new.jpg' }] });
    await user.press(screen.getByRole('button', { name: 'Змінити фото' }));
    await waitFor(() => expect(screen.queryByText(/Не вдалося зберегти фото/)).toBeNull());

    await user.press(screen.getByRole('button', { name: 'Часовий пояс: Київ (Europe/Kyiv)' }));
    await user.press(await screen.findByText('Варшава'));
    jest.spyOn(svc, 'updateVenue').mockRejectedValueOnce(new PlatformError('NETWORK'));
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith('venue-zhyto', 1, { timezone: 'Europe/Warsaw' }));
  });

  it('зміна закладу: збій завантаження', async () => {
    const svc = service();
    jest.spyOn(svc, 'getVenue').mockRejectedValueOnce(new PlatformError('NETWORK'));
    await wrap(<EditVenueScreen service={svc} venueId="venue-zhyto" onClose={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByText('Не вдалося завантажити заклад. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
  });

  it('новий пароль: короткий пароль і збій звʼязку', async () => {
    const svc = service();
    jest.spyOn(svc, 'resetAdminPassword').mockRejectedValueOnce(new PlatformError('NETWORK'));
    const user = userEvent.setup();
    await wrap(<AdminPasswordScreen service={svc} venueId="venue-zhyto" adminId="adm-maria" adminName="Марія Гнатюк" onClose={jest.fn()} onDone={jest.fn()} />);
    await user.press(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(screen.getByText('Щонайменше 12 символів · зараз 0')).toBeOnTheScreen();
    await user.press(screen.getAllByRole('button', { name: 'Показати пароль' })[0]!);
    await user.type(screen.getByLabelText('Новий пароль'), 'zhyto-nove-2026');
    await user.type(screen.getByLabelText('Повторіть пароль'), 'zhyto-nove-2026');
    await user.press(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await screen.findByText('Не вдалося змінити пароль. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
  });

  it('ключі: збій завантаження з повтором, скасування й збій відкликання, «Новий ключ»', async () => {
    const svc = service();
    jest.spyOn(svc, 'listApiKeys').mockRejectedValueOnce(new PlatformError('NETWORK'));
    jest.spyOn(svc, 'revokeApiKey').mockRejectedValueOnce(new PlatformError('NETWORK'));
    const onAdd = jest.fn();
    const user = userEvent.setup();
    await wrap(<ApiKeysScreen service={svc} onAdd={onAdd} />);
    await user.press(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    await user.press(await screen.findByRole('button', { name: 'Відкликати: Робочий сервер' }));
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    await user.press(screen.getByRole('button', { name: 'Відкликати: Робочий сервер' }));
    await user.press(screen.getByRole('button', { name: 'Відкликати' }));
    expect(await screen.findByText('Не вдалося відкликати ключ. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Новий ключ' }));
    expect(onAdd).toHaveBeenCalled();
  });

  it('новий ключ: порожня назва, збій звʼязку; «Завершити»; ключ зникає з буфера за хвилину', async () => {
    jest.useFakeTimers();
    const clipboard = jest.requireMock<{ setStringAsync: jest.Mock; getStringAsync: jest.Mock }>('expo-clipboard');
    const svc = service();
    jest.spyOn(svc, 'createApiKey').mockRejectedValueOnce(new PlatformError('NETWORK'));
    const onDone = jest.fn();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await wrap(<NewApiKeyScreen service={svc} onClose={jest.fn()} onDone={onDone} />);
    await user.press(screen.getByRole('button', { name: 'Створити ключ' }));
    expect(screen.getByText('Вкажіть назву')).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Назва'), 'Сервер');
    await user.press(screen.getByRole('button', { name: 'Створити ключ' }));
    expect(await screen.findByText('Не вдалося створити ключ. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Створити ключ' }));
    await user.press(await screen.findByRole('button', { name: 'Скопіювати ключ' }));
    const key = clipboard.setStringAsync.mock.calls.at(-1)?.[0] as string;
    clipboard.getStringAsync.mockResolvedValueOnce(key);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await waitFor(() => expect(clipboard.setStringAsync).toHaveBeenLastCalledWith(''));
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    await user.press(screen.getByRole('button', { name: 'Готово' }));
    expect(onDone).toHaveBeenCalled();
    jest.useRealTimers();
  });
});
