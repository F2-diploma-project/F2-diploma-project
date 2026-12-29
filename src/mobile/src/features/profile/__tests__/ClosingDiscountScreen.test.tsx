import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { createMockClosingDiscountService, validateSteps } from '../../../data/closingDiscount';
import { PricingError } from '../../../data/pricing';
import { ThemeProvider } from '../../../theme';
import { ClosingDiscountScreen } from '../ClosingDiscountScreen';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);

describe('validateSteps', () => {
  it('приймає кроки зі зростанням знижки', () => {
    expect(validateSteps([{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }])).toEqual([
      { starts_at: null, percent: null },
      { starts_at: null, percent: null },
    ]);
  });

  it('показує помилки формату, повтору, меж і порядку', () => {
    expect(validateSteps([{ starts_at: '25:00', percent: 5 }])).toEqual([{ starts_at: 'Вкажіть час у форматі 20:00.', percent: 'Від 10 до 70 %.' }]);
    expect(validateSteps([{ starts_at: '20:00', percent: 30 }, { starts_at: '20:00', percent: 40 }])[1].starts_at).toBe('Цей час уже є.');
    expect(validateSteps([{ starts_at: '20:00', percent: 50 }, { starts_at: '21:00', percent: 40 }])[1].percent).toBe('Пізніший крок має бути з більшою знижкою.');
  });
});

describe('Знижка до закриття (TC-1.5)', () => {
  const open = async (service = createMockClosingDiscountService({ delayMs: 0 })) => {
    const props = { onBack: jest.fn(), onSaved: jest.fn() };
    await wrap(<ClosingDiscountScreen service={service} {...props} />);
    await screen.findByRole('switch', { name: 'Знижувати ціну ввечері' });
    return { service, ...props, user: userEvent.setup() };
  };

  it('заголовок, перемикач вимкнено, банер-пояснення, кнопка «Додати крок»', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Знижка до закриття' })).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Знижувати ціну ввечері' })).not.toBeChecked();
    expect(screen.getByText('У вказаний час ціна лотів знижується від ціни меню, але не нижче собівартості. Лот-сюрприз не змінюється.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Додати крок' })).toBeOnTheScreen();
  });

  it('додає два кроки, зберігає і передає їх сервісу', async () => {
    const { service, user, onSaved } = await open();
    const spy = jest.spyOn(service, 'save');
    await user.press(screen.getByRole('switch', { name: 'Знижувати ціну ввечері' }));
    await user.press(screen.getByRole('button', { name: 'Додати крок' }));
    await user.type(screen.getByLabelText('Час, крок 1'), '20:00');
    await user.type(screen.getByLabelText('Знижка, %, крок 1'), '30');
    await user.press(screen.getByRole('button', { name: 'Додати крок' }));
    await user.type(screen.getByLabelText('Час, крок 2'), '21:00');
    await user.type(screen.getByLabelText('Знижка, %, крок 2'), '50');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith({ enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] });
  });

  it('не зберігає з помилкою й показує її під полем', async () => {
    const { service, user, onSaved } = await open();
    const spy = jest.spyOn(service, 'save');
    await user.press(screen.getByRole('button', { name: 'Додати крок' }));
    await user.type(screen.getByLabelText('Час, крок 1'), '25:00');
    await user.type(screen.getByLabelText('Знижка, %, крок 1'), '30');
    await user.press(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Вкажіть час у форматі 20:00.')).toBeOnTheScreen();
    expect(spy).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('прибирає крок і не дає додати більше трьох', async () => {
    const { user } = await open();
    for (let i = 0; i < 3; i += 1) await user.press(screen.getByRole('button', { name: 'Додати крок' }));
    expect(screen.queryByRole('button', { name: 'Додати крок' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Прибрати крок 3' }));
    expect(screen.queryByLabelText('Час, крок 3')).toBeNull();
    expect(screen.getByRole('button', { name: 'Додати крок' })).toBeOnTheScreen();
  });

  it('без доступу показує «Немає доступу»', async () => {
    const service = createMockClosingDiscountService({ delayMs: 0 });
    jest.spyOn(service, 'get').mockRejectedValue(new PricingError('FORBIDDEN'));
    await wrap(<ClosingDiscountScreen service={service} onBack={jest.fn()} onSaved={jest.fn()} />);
    expect(await screen.findByText('Немає доступу')).toBeOnTheScreen();
  });
});
