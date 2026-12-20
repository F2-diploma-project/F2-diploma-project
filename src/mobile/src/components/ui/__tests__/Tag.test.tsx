import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import { colors, size, space } from '../../../theme/tokens';
import { LotCard } from '../LotCard';
import { Tag } from '../Tag';
import { PendingOrdersList } from '../../../features/orders/PendingOrdersList';
import type { StaffLot } from '../../../data/types';
import type { VenueOrder } from '../../../data/orders';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const L = colors.light;

/** Розміри мітки без кольору — мають збігатися всюди (правило «Компоненти»: одна «Мітка»). */
const geometry = (el: { props: Record<string, unknown> }) => {
  const { backgroundColor: _bg, ...rest } = StyleSheet.flatten(el.props.style as never) as Record<string, unknown>;
  return rest;
};

describe('Мітка', () => {
  it('розміри з токенів: відступи 2 / 8 / 10, іконка 14, між іконкою й текстом 4, текст body/medium', async () => {
    await wrap(<Tag testID="t" icon="schedule" label="Очікує видачі" tone="info" />);
    expect(screen.getByTestId('t')).toHaveStyle({ paddingVertical: size.tagChipPadY, paddingLeft: size.tagChipPadLeft, paddingRight: size.tagChipPadRight, gap: space.xs, backgroundColor: L.primaryContainer });
    expect(size).toMatchObject({ tagChipPadY: 2, tagChipPadLeft: 8, tagChipPadRight: 10, iconChip: 14 });
    expect(screen.getByText('Очікує видачі')).toHaveStyle({ fontSize: 14, color: L.onPrimaryContainer });
  });

  it('тони відрізняються лише кольором', async () => {
    const tones = { info: L.primaryContainer, warning: L.tertiaryContainer, error: L.errorContainer, neutral: L.surfaceVariant } as const;
    const shapes: object[] = [];
    for (const [tone, bg] of Object.entries(tones)) {
      const view = await wrap(<Tag testID={`t-${tone}`} icon="schedule" label="Мітка" tone={tone as keyof typeof tones} />);
      const el = view.getByTestId(`t-${tone}`);
      expect(el).toHaveStyle({ backgroundColor: bg });
      shapes.push(geometry(el));
      await view.unmount();
    }
    shapes.forEach((s) => expect(s).toEqual(shapes[0]));
  });

  it('«Лишився останній» і «Вікно минуло» — однакові за розмірами', async () => {
    const lot: StaffLot = { id: 'l1', name: 'Кіш', base_price_minor: 6000, regular_price_minor: 12000, quantity: 1, unit: 'pcs', pickup_to: '2026-12-20T19:00:00.000Z', status: 'active', is_bundle: false, photo: null, allergens: [], version: 1 };
    const a = await wrap(<LotCard lot={lot} onPress={jest.fn()} />);
    const low = geometry(a.getByTestId('low-stock'));
    await a.unmount();
    const order = { order_id: 'a', lot_name: 'Кіш', photo: null, quantity: 1, unit_price_minor: 6000, total_minor: 6000, currency: 'UAH', pickup_from: '2026-12-20T17:00:00.000Z', pickup_to: '2026-12-20T18:00:00.000Z', purchased_at: '2026-12-20T15:00:00.000Z', status: 'awaiting_pickup', redeemed_at: null, today: true, expired: true } as VenueOrder;
    const b = await wrap(<PendingOrdersList orders={[order]} loaded onOpen={jest.fn()} bottomInset={0} />);
    expect(geometry(b.getByTestId('order-expired'))).toEqual(low);
  });
});
