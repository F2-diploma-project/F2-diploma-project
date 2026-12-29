import { mergeSameMenuItems } from './same-dish-merger';
import type { VisionItem } from './vision-response.validator';

const menu = [
  { id: 'm-croissant', name: 'Круасан з мигдалем' },
  { id: 'm-coffee', name: 'Кава фільтр' },
];
const item = (name: string, quantity: number, confidence: number, box: VisionItem['box'] = null): VisionItem => ({ name, quantity, confidence, box });

describe('mergeSameMenuItems (рішення Марії 2026-12-28: одна страва меню — одна чернетка)', () => {
  it('six confident croissants x1 become one croissant x6', () => {
    const six = Array.from({ length: 6 }, () => item('Круасан з мигдалем', 1, 0.99));
    expect(mergeSameMenuItems(six, menu)).toEqual([item('Круасан з мигдалем', 6, 0.99)]);
  });

  it('matches the menu name ignoring case and spaces, keeps the first position and the lowest confidence', () => {
    const merged = mergeSameMenuItems(
      [item('Кава фільтр', 1, 0.95), item('Круасан з мигдалем', 10, 0.85), item(' круасан  з мигдалем', 38, 0.79)],
      menu,
    );
    expect(merged).toEqual([item('Кава фільтр', 1, 0.95), item('Круасан з мигдалем', 48, 0.79)]);
  });

  it('keeps a confident and an uncertain line of one dish apart, so the uncertain one still goes to review', () => {
    const merged = mergeSameMenuItems([item('Кава фільтр', 2, 0.9), item('Кава фільтр', 1, 0.4), item('Кава фільтр', 1, 0.5)], menu);
    expect(merged).toEqual([item('Кава фільтр', 2, 0.9), item('Кава фільтр', 2, 0.4)]);
  });

  it('does not merge names outside the menu: two different loaves may share a plain name', () => {
    const loaves = [item('Хліб', 1, 0.85), item('Хліб', 1, 0.8)];
    expect(mergeSameMenuItems(loaves, menu)).toEqual(loaves);
  });

  it('a merged box covers all boxes; boxes that are null are skipped, all null stays null', () => {
    const merged = mergeSameMenuItems(
      [
        item('Круасан з мигдалем', 1, 0.9, { x: 0.1, y: 0.2, width: 0.2, height: 0.1 }),
        item('Круасан з мигдалем', 1, 0.9, null),
        item('Круасан з мигдалем', 1, 0.9, { x: 0.5, y: 0.1, width: 0.3, height: 0.4 }),
      ],
      menu,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.quantity).toBe(3);
    const box = merged[0]?.box;
    expect([box?.x, box?.y]).toEqual([0.1, 0.1]);
    expect(box?.width).toBeCloseTo(0.7, 6);
    expect(box?.height).toBeCloseTo(0.4, 6);
    expect(mergeSameMenuItems([item('Кава фільтр', 1, 0.9), item('Кава фільтр', 1, 0.9)], menu)[0]?.box).toBeNull();
  });

  it('leaves an all-spaces name alone', () => {
    const blanks = [item('  ', 1, 0.9), item('  ', 1, 0.9)];
    expect(mergeSameMenuItems(blanks, menu)).toEqual(blanks);
  });
});
