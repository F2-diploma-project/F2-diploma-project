import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockOperatorNetworkService } from '../../../../data/mockNetwork';
import { NetworkError, type OperatorNetworkService } from '../../../../data/network';
import { ThemeProvider } from '../../../../theme';
import { AddNetworkVenueScreen } from '../AddNetworkVenueScreen';
import { NetworkDetailScreen } from '../NetworkDetailScreen';
import { NetworkOwnerScreen } from '../NetworkOwnerScreen';
import { NetworksScreen } from '../NetworksScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const service = () => createMockOperatorNetworkService({ delayMs: 0 });
const failing = () => createMockOperatorNetworkService({ delayMs: 0, fail: true });
const owner = { id: 'own-khlib', name: 'Оксана Мельник', login: 'owner.khlib' };

describe('власник мережі в оператора', () => {
  it('скинути пароль і вимкнути — з підтвердженням', async () => {
    const onReset = jest.fn();
    const onDeactivated = jest.fn();
    const user = userEvent.setup();
    await wrap(<NetworkOwnerScreen service={service()} networkId="network-khlib" owner={owner} onBack={jest.fn()} onResetPassword={onReset} onDeactivated={onDeactivated} />);
    expect(screen.getByText('owner.khlib')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /Скинути пароль/ }));
    expect(onReset).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: /Вимкнути власника/ }));
    expect(screen.getByText('Вимкнути власника?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Вимкнути' }));
    expect(onDeactivated).toHaveBeenCalled();
  });

  it('скасувати вимкнення; збій звʼязку — помилка', async () => {
    const onDeactivated = jest.fn();
    const user = userEvent.setup();
    await wrap(<NetworkOwnerScreen service={failing()} networkId="network-khlib" owner={owner} onBack={jest.fn()} onResetPassword={jest.fn()} onDeactivated={onDeactivated} />);
    await user.press(screen.getByRole('button', { name: /Вимкнути власника/ }));
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    await user.press(screen.getByRole('button', { name: /Вимкнути власника/ }));
    await user.press(screen.getByRole('button', { name: 'Вимкнути' }));
    expect(await screen.findByText('Не вдалося вимкнути власника. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
    expect(onDeactivated).not.toHaveBeenCalled();
  });
});

describe('додати точку в мережу — стани', () => {
  it('збій завантаження → «Спробувати ще раз»', async () => {
    const user = userEvent.setup();
    await wrap(<AddNetworkVenueScreen service={failing()} networkId="network-khlib" onClose={jest.fn()} onAdded={jest.fn()} />);
    expect(await screen.findByText('Не вдалося завантажити заклади')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('Не вдалося завантажити заклади')).toBeOnTheScreen();
  });

  it('усі заклади вже в мережах', async () => {
    const s: OperatorNetworkService = { ...service(), freeVenues: async () => [] };
    await wrap(<AddNetworkVenueScreen service={s} networkId="network-khlib" onClose={jest.fn()} onAdded={jest.fn()} />);
    expect(await screen.findByText('Усі заклади вже в мережах')).toBeOnTheScreen();
  });

  it('заклад уже в іншій мережі; інша помилка — звʼязок', async () => {
    const base = service();
    const addVenue = jest.fn().mockRejectedValueOnce(new NetworkError('VENUE_IN_OTHER_NETWORK')).mockRejectedValueOnce(new NetworkError('NETWORK'));
    const user = userEvent.setup();
    await wrap(<AddNetworkVenueScreen service={{ ...base, addVenue }} networkId="network-khlib" onClose={jest.fn()} onAdded={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: /^Кавʼярня «Зерно»/ }));
    expect(await screen.findByText('Цей заклад уже в іншій мережі.')).toBeOnTheScreen();
    await user.press(await screen.findByRole('button', { name: /^Кавʼярня «Зерно»/ }));
    expect(await screen.findByText('Не вдалося додати точку. Перевірте звʼязок і спробуйте ще раз.')).toBeOnTheScreen();
  });
});

describe('мережі оператора — збої', () => {
  it('список мереж не завантажився', async () => {
    const user = userEvent.setup();
    await wrap(<NetworksScreen service={failing()} onAdd={jest.fn()} onOpen={jest.fn()} />);
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });

  it('деталі мережі не завантажились', async () => {
    const user = userEvent.setup();
    await wrap(<NetworkDetailScreen service={failing()} networkId="network-khlib" onBack={jest.fn()} onAddVenue={jest.fn()} onAddOwner={jest.fn()} onOpenOwner={jest.fn()} />);
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeOnTheScreen();
  });

  it('деталі: власник, додати точку й власника', async () => {
    const onOpenOwner = jest.fn();
    const onAddVenue = jest.fn();
    const onAddOwner = jest.fn();
    const user = userEvent.setup();
    await wrap(<NetworkDetailScreen service={service()} networkId="network-khlib" onBack={jest.fn()} onAddVenue={onAddVenue} onAddOwner={onAddOwner} onOpenOwner={onOpenOwner} />);
    await screen.findByText('Оксана Мельник');
    await user.press(screen.getByRole('button', { name: /Оксана Мельник/ }));
    expect(onOpenOwner).toHaveBeenCalledWith(expect.objectContaining({ id: 'own-khlib' }));
    await user.press(screen.getByRole('button', { name: /Додати точку/ }));
    await user.press(screen.getByRole('button', { name: /Додати власника/ }));
    expect(onAddVenue).toHaveBeenCalled();
    expect(onAddOwner).toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: /^Пекарня «Хліб» — Поділ/ }));
    await user.press(screen.getByRole('button', { name: 'Скасувати' }));
    expect(screen.getByRole('button', { name: /^Пекарня «Хліб» — Поділ/ })).toBeOnTheScreen();
  });
});
