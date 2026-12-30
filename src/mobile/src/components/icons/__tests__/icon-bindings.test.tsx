import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../../theme';
import { size } from '../../../theme/tokens';
import { Toggle } from '../../ui/Toggle';
import { SourceLabel } from '../../../features/menu/MenuItemCard';
import { Avatar, StatusPill } from '../../../features/staff/StaffCard';
import type { Staff } from '../../../data/staff';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

const wrap = (ui: ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);

const anonymized: Staff = { id: 's', login: 'anonymized-x', display_name: 'Знеособлений працівник', role: 'cashier', is_active: false, created_at: '2026-10-01T09:00:00.000Z' };

/** Аудит іконок (навичка icon-design, рішення Марії 2026-12-21). */
describe('Іконки: розміри з токенів і прості форми в мітках', () => {
  it('мітка джерела «з каси» — іконка cached (рішення Марії 2026-12-22: оптично рівна олівцю «вручну»), компонент «Мітка»', async () => {
    await wrap(<SourceLabel source="pos" />);
    expect(screen.getByTestId('icon-cached', { includeHiddenElements: true })).toHaveStyle({ width: size.iconChip, height: size.iconChip });
    expect(screen.queryByTestId('icon-point_of_sale', { includeHiddenElements: true })).toBeNull();
    // З великої літери, як інші мітки: малі літери нижчі й виглядають опущеними (правка Марії 2026-12-22).
    expect(screen.getByText('З каси')).toBeOnTheScreen();
    expect(screen.getByTestId('source-label-pos')).toHaveStyle({ paddingLeft: size.tagChipPadLeft, paddingRight: size.tagChipPadRight });
  });

  it('стан касира — компонент «Мітка» з іконкою 14 з токена', async () => {
    await wrap(<StatusPill status="off" />);
    expect(screen.getByTestId('icon-person_off', { includeHiddenElements: true })).toHaveStyle({ width: size.iconChip, height: size.iconChip });
    expect(screen.getByTestId('staff-status-off')).toHaveStyle({ paddingLeft: size.tagChipPadLeft, paddingRight: size.tagChipPadRight });
  });

  it('знеособлений касир в аватарі — person_off розміру icon (24), не «сирі» 22', async () => {
    await wrap(<Avatar staff={anonymized} />);
    expect(screen.getByTestId('icon-person_off', { includeHiddenElements: true })).toHaveStyle({ width: size.icon, height: size.icon });
  });

  it('галочка в перемикачі — 14 (iconChip), як у малих капсулах (правило іконок 2026-12-24)', async () => {
    await wrap(<Toggle value onValueChange={jest.fn()} accessibilityLabel="Сповіщення" />);
    expect(screen.getByTestId('icon-check', { includeHiddenElements: true })).toHaveStyle({ width: size.iconChip, height: size.iconChip });
  });
});
