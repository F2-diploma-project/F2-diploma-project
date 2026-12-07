import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { AuthProvider, useAuth, type AuthService } from '../auth';

function Probe() {
  const auth = useAuth();
  return (
    <>
      <Text testID="who">{auth.session ? `${auth.session.role}:${auth.session.login}` : 'гість'}</Text>
      <Text testID="in" onPress={() => auth.signIn({ role: 'admin', login: 'admin.maria' })}>in</Text>
      <Text testID="out" onPress={() => auth.signOut()}>out</Text>
      <Text testID="ready">{auth.ready ? 'так' : 'ні'}</Text>
    </>
  );
}

describe('сесія', () => {
  it('спершу гість, після входу — роль, після виходу — знову гість', async () => {
    await render(<AuthProvider><Probe /></AuthProvider>);
    expect(screen.getByTestId('who')).toHaveTextContent('гість');
    await act(async () => screen.getByTestId('in').props.onPress());
    expect(screen.getByTestId('who')).toHaveTextContent('admin:admin.maria');
    await act(async () => screen.getByTestId('out').props.onPress());
    expect(screen.getByTestId('who')).toHaveTextContent('гість');
  });
});

describe('сесія з сервісом входу', () => {
  function serviceWith(stored: { role: 'admin' | 'cashier'; login: string } | null) {
    let expire: () => void = () => undefined;
    const service: AuthService = {
      login: jest.fn(),
      restore: jest.fn(async () => stored),
      logout: jest.fn(async () => undefined),
      onSessionExpired: (listener) => {
        expire = listener;
        return () => undefined;
      },
    };
    return { service, expire: () => expire() };
  }

  it('після перезапуску відновлює збережений вхід; поки перевіряє — ready = false', async () => {
    const { service } = serviceWith({ role: 'cashier', login: 'cashier.olena' });
    await render(<AuthProvider service={service}><Probe /></AuthProvider>);
    expect(await screen.findByText('cashier:cashier.olena')).toBeTruthy();
    expect(screen.getByTestId('ready')).toHaveTextContent('так');
  });

  it('вихід викликає logout сервісу', async () => {
    const { service } = serviceWith({ role: 'admin', login: 'admin.maria' });
    await render(<AuthProvider service={service}><Probe /></AuthProvider>);
    await screen.findByText('admin:admin.maria');
    await act(async () => screen.getByTestId('out').props.onPress());
    expect(service.logout).toHaveBeenCalled();
    expect(screen.getByTestId('who')).toHaveTextContent('гість');
  });

  it('сервер завершив сесію → знову гість', async () => {
    const { service, expire } = serviceWith({ role: 'admin', login: 'admin.maria' });
    await render(<AuthProvider service={service}><Probe /></AuthProvider>);
    await screen.findByText('admin:admin.maria');
    await act(async () => expire());
    expect(screen.getByTestId('who')).toHaveTextContent('гість');
  });
});
