import type { StaffSession } from './auth';

/** Перший екран після входу: оператор — «Заклади», власник мережі в «Усіх точках» — «Мережа», решта — «Лоти». */
export function homeOf(session: StaffSession): '/venues' | '/network' | '/lots' {
  if (session.role === 'operator') return '/venues';
  if (session.role === 'owner') return '/network';
  return '/lots';
}
