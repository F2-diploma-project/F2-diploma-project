import { nameBesideSurpriseTag } from '../surprise';

describe('nameBesideSurpriseTag (рішення Марії, 2026-12-22)', () => {
  it('поруч із міткою «Сюрприз» лишає лише категорію', () => {
    expect(nameBesideSurpriseTag('Сюрприз · Випічка')).toBe('Випічка');
  });

  it('інша назва чи порожня категорія — без змін', () => {
    expect(nameBesideSurpriseTag('Круасан')).toBe('Круасан');
    expect(nameBesideSurpriseTag('Сюрприз · ')).toBe('Сюрприз · ');
  });
});
