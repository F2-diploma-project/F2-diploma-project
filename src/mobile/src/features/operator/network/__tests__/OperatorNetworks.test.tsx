import { render, screen, userEvent } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockOperatorNetworkService } from '../../../../data/mockNetwork';
import { ThemeProvider } from '../../../../theme';
import { typeScale } from '../../../../theme/tokens';
import { AddNetworkVenueScreen } from '../AddNetworkVenueScreen';
import { NetworkDetailScreen } from '../NetworkDetailScreen';
import { NetworksScreen } from '../NetworksScreen';
import { NewNetworkScreen } from '../NewNetworkScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const service = () => createMockOperatorNetworkService({ delayMs: 0 });

describe('мережі оператора (PRD 7)', () => {
  it('список мереж з кількістю точок і власників', async () => {
    const onOpen = jest.fn();
    const user = userEvent.setup();
    await wrap(<NetworksScreen service={service()} onAdd={jest.fn()} onOpen={onOpen} />);
    await user.press(await screen.findByRole('button', { name: 'Пекарні «Хліб», 3 точки · 1 власник' }));
    expect(onOpen).toHaveBeenCalledWith('network-khlib');
    expect(screen.getByRole('button', { name: 'Нова мережа' })).toBeOnTheScreen();
  });

  it('нова мережа: порожня назва — помилка, інакше створено', async () => {
    const onCreated = jest.fn();
    const user = userEvent.setup();
    await wrap(<NewNetworkScreen service={service()} onClose={jest.fn()} onCreated={onCreated} />);
    await user.press(screen.getByRole('button', { name: 'Створити' }));
    expect(screen.getByText('Введіть назву мережі')).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Назва мережі'), 'Кавʼярні «Зерно»');
    await user.press(screen.getByRole('button', { name: 'Створити' }));
    expect(onCreated).toHaveBeenCalledWith('network-new-1');
  });

  it('вивести точку з мережі — з підтвердженням', async () => {
    const user = userEvent.setup();
    await wrap(<NetworkDetailScreen service={service()} networkId="network-khlib" onBack={jest.fn()} onAddVenue={jest.fn()} onAddOwner={jest.fn()} onOpenOwner={jest.fn()} />);
    await user.press(await screen.findByRole('button', { name: /^Пекарня «Хліб» — Поділ/ }));
    expect(screen.getByText('Вивести точку з мережі?')).toBeOnTheScreen();
    expect(screen.getByText(/Власники мережі більше не бачитимуть цю точку\. Дані точки залишаться\./)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Вивести з мережі' }));
    expect(screen.queryByRole('button', { name: /^Пекарня «Хліб» — Поділ/ })).toBeNull();
    expect(screen.getByText('Оксана Мельник')).toBeOnTheScreen();
  });

  it('заголовки «Точки» й «Власники» — title/small, як інші заголовки розділів', async () => {
    await wrap(<NetworkDetailScreen service={service()} networkId="network-khlib" onBack={jest.fn()} onAddVenue={jest.fn()} onAddOwner={jest.fn()} onOpenOwner={jest.fn()} />);
    for (const name of ['Точки', 'Власники']) expect(await screen.findByRole('header', { name })).toHaveStyle({ fontSize: typeScale.titleSmall.fontSize });
  });

  it('додати точку: лише вільні заклади', async () => {
    const onAdded = jest.fn();
    const user = userEvent.setup();
    await wrap(<AddNetworkVenueScreen service={service()} networkId="network-khlib" onClose={jest.fn()} onAdded={onAdded} />);
    await user.press(await screen.findByRole('button', { name: /^Кавʼярня «Зерно»/ }));
    expect(onAdded).toHaveBeenCalled();
  });
});
