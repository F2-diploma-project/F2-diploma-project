import type { RecognitionItem } from '../../data/recognition';

/**
 * Які страви з фото вітрини потрапляють у майстер «Новий сюрприз» (PRD 4.13.5, 4.14.3):
 * з галочкою — зв'язані з меню й прийняті (упевнено розпізнані або підтверджені касиром у «Перевірте»);
 * без галочки, але запропоновані — зв'язані з меню, що ще чекають перевірки. Страв поза меню й відхилених немає.
 */
export function surprisePrefill(items: readonly RecognitionItem[]): { checked: string[]; suggested: string[] } {
  const ids = (statuses: RecognitionItem['review_status'][]) => [
    ...new Set(items.filter((i) => i.menu_item_id !== null && statuses.includes(i.review_status)).map((i) => i.menu_item_id as string)),
  ];
  const checked = ids(['auto_accepted', 'accepted']);
  return { checked, suggested: ids(['pending_review']).filter((id) => !checked.includes(id)) };
}
