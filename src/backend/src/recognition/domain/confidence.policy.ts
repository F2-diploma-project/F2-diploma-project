export const CONFIDENCE_THRESHOLD = 0.7;

export type ItemStatus = 'auto_accepted' | 'pending_review';

/** Auto-accepted only when confidence >= 0.7 AND the name matched a menu item. */
export function classifyItem(confidence: number, matchedMenu: boolean): ItemStatus {
  return matchedMenu && confidence >= CONFIDENCE_THRESHOLD ? 'auto_accepted' : 'pending_review';
}
