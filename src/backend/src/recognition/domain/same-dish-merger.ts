import { classifyItem } from './confidence.policy';
import { matchMenuItem, normalizeName, type MenuNameEntry } from './menu-matcher';
import type { PhotoBox, VisionItem } from './vision-response.validator';

/** The smallest box that covers every given box; null when there is none. */
function coverBoxes(boxes: (PhotoBox | null)[]): PhotoBox | null {
  const known = boxes.filter((box): box is PhotoBox => box !== null);
  if (known.length === 0) return null;
  const left = Math.min(...known.map((b) => b.x));
  const top = Math.min(...known.map((b) => b.y));
  const right = Math.max(...known.map((b) => b.x + b.width));
  const bottom = Math.max(...known.map((b) => b.y + b.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Vision often lists one dish of the menu several times (six croissants as six lines). Lines that match the same
 * menu item and get the same review outcome become one line: quantities summed, the lowest confidence, a box that
 * covers them all, at the position of the first line. A confident and an uncertain line stay apart, so the uncertain
 * one still goes to review. Names outside the menu are never merged: two loaves called «Хліб» may be different
 * breads. Decision of Maria, 2026-12-28.
 */
export function mergeSameMenuItems(items: readonly VisionItem[], menu: readonly MenuNameEntry[]): VisionItem[] {
  const result: VisionItem[] = [];
  const groups = new Map<string, { index: number; boxes: (PhotoBox | null)[] }>();
  for (const dish of items) {
    const menuItem = normalizeName(dish.name) === '' ? null : matchMenuItem(dish.name, menu);
    if (!menuItem) {
      result.push(dish);
      continue;
    }
    const key = `${menuItem.id}|${classifyItem(dish.confidence, true)}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { index: result.length, boxes: [dish.box] });
      result.push({ ...dish });
      continue;
    }
    const merged = result[group.index];
    group.boxes.push(dish.box);
    result[group.index] = {
      ...merged,
      quantity: merged.quantity + dish.quantity,
      confidence: Math.min(merged.confidence, dish.confidence),
      box: coverBoxes(group.boxes),
    };
  }
  return result;
}
