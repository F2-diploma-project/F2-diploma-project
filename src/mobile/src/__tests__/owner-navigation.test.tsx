import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../theme';
import { AuthProvider, ownerSession, type StaffSession } from '../data/auth';
import Index from '../app/index';
import StaffLayout from '../app/(staff)/_layout';
import TabsLayout from '../app/(staff)/(tabs)/_layout';
import TabLots from '../app/(staff)/(tabs)/lots';
import TabMore from '../app/(staff)/(tabs)/more';
import OwnerLayout from '../app/(owner)/_layout';
import OwnerTabs from '../app/(owner)/(tabs)/_layout';
import NetworkTab from '../app/(owner)/(tabs)/network';
import PointsTab from '../app/(owner)/(tabs)/points';
import OwnerProfile from '../app/(owner)/(tabs)/owner-profile';
import SwitchVenue from '../app/switch-venue';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
jest.mock('expo-camera', () => ({ useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()], CameraView: () => null }));

let session: StaffSession | null = ownerSession('owner.khlib', null);

const routes = {
  _layout: () => (
    <ThemeProvider>
      <AuthProvider initialSession={session}>
        <Slot />
      </AuthProvider>
    </ThemeProvider>
  ),
  index: Index,
  'switch-venue': SwitchVenue,
  '(staff)/_layout': StaffLayout,
  '(staff)/(tabs)/_layout': TabsLayout,
  '(staff)/(tabs)/lots': TabLots,
  '(staff)/(tabs)/more': TabMore,
  '(owner)/_layout': OwnerLayout,
  '(owner)/(tabs)/_layout': OwnerTabs,
  '(owner)/(tabs)/network': NetworkTab,
  '(owner)/(tabs)/points': PointsTab,
  '(owner)/(tabs)/owner-profile': OwnerProfile,
};

const header = (name: string) => screen.findByRole('header', { name }, { timeout: 3000 });

describe('Навігація власника мережі (PRD 7)', () => {
  afterEach(() => {
    session = ownerSession('owner.khlib', null);
  });

  it('«Усі точки»: з головної — «Мережа», екрани точки ведуть туди ж', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await header('Пекарні «Хліб»')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Мережа' })).toBeSelected();
    await renderRouter(routes, { initialUrl: '/lots' });
    expect(await header('Пекарні «Хліб»')).toBeOnTheScreen();
  });

  it('з «Точок» — у точку з вкладками адміністратора, а в «Ще» — «Змінити точку»', async () => {
    const user = userEvent.setup();
    await renderRouter(routes, { initialUrl: '/points' });
    await user.press(await screen.findByRole('button', { name: /^Пекарня «Хліб» — Поділ/ }, { timeout: 3000 }));
    expect(await screen.findByRole('tab', { name: 'Ще' }, { timeout: 3000 })).toBeOnTheScreen();
    await user.press(screen.getByRole('tab', { name: 'Ще' }));
    expect(await screen.findByRole('button', { name: 'Точка мережі, Пекарня «Хліб» — Поділ' }, { timeout: 3000 })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Змінити точку' })).toBeOnTheScreen();
  });
});
