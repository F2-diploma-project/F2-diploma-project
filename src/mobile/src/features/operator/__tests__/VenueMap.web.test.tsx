import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme';
import { VenueMap } from '../VenueMap.web';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

describe('Мапа у вебі', () => {
  it('замість мапи — широта й довгота; точка передається, коли обидва числа введено', async () => {
    const onPick = jest.fn();
    await render(
      <ThemeProvider>
        <VenueMap point={{ latitude: 50.45, longitude: 30.52 }} onPick={onPick} />
      </ThemeProvider>,
    );
    expect(screen.getByLabelText('Широта')).toHaveDisplayValue('50.45');
    await fireEvent.changeText(screen.getByLabelText('Широта'), '49,84');
    expect(onPick).toHaveBeenLastCalledWith({ latitude: 49.84, longitude: 30.52 });
    await fireEvent.changeText(screen.getByLabelText('Довгота'), '');
    await fireEvent.changeText(screen.getByLabelText('Довгота'), '24.03');
    expect(onPick).toHaveBeenLastCalledWith({ latitude: 49.84, longitude: 24.03 });
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it('без вибору точки (список закладів) мапи у вебі немає', async () => {
    await render(
      <ThemeProvider>
        <VenueMap venues={[]} />
      </ThemeProvider>,
    );
    expect(screen.queryByLabelText('Широта')).toBeNull();
  });
});
