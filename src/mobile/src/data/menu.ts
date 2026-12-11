/** Меню закладу — `GET /v1/venue/categories`, `/v1/venue/menu-items` (`docs/api/openapi.yaml`). */
import type { AllergenCode } from './types';

export interface Category {
  id: string;
  name: string;
}

/**
 * Позиція меню (`MenuItem`). `photo` — `photo_url` з API (у заглушці ще й вбудоване фото).
 * `source` — звідки позиція: з каси чи додана вручну; в API його немає, бо каси на сервері ще немає,
 * тож позиції з сервера — завжди `manual`.
 */
export interface MenuItem {
  id: string;
  name: string;
  category_id: string;
  base_price_minor: number;
  allergens: AllergenCode[];
  /** Версія для зміни (оптимістичне блокування, як у лотів). */
  version: number;
  created_at: string;
  updated_at: string;
  photo: number | string | null;
  source: 'pos' | 'manual';
}

/** Нова позиція (`MenuItemInput`). */
export type MenuItemInput = Pick<MenuItem, 'name' | 'category_id' | 'base_price_minor'> & { allergens?: MenuItem['allergens'] };

/** Зміна позиції (`MenuItemPatch`): прочитана версія й лише змінювані поля. */
export type MenuItemPatch = Pick<MenuItem, 'version'> & Partial<Pick<MenuItem, 'name' | 'category_id' | 'base_price_minor' | 'allergens'>>;

/** Стан підключення каси. В API ще немає — лише заглушка для екранів «Меню» й «Налаштування». */
export interface PosStatus {
  connected: boolean;
  provider: 'Poster' | 'Syrve' | null;
  /** Час щоденного імпорту залишків, «20:00». */
  import_time: string | null;
  /** За скільки хвилин до закриття закладу запускається імпорт. */
  import_before_close_min: number | null;
}

/**
 * `VALIDATION` — 400, сервер не прийняв дані; `FORBIDDEN` — 403, немає доступу; `VERSION_CONFLICT` — позицію щойно
 * змінив хтось інший; `READ_ONLY` — лише заглушка (позиція з каси); `NETWORK` — немає зв'язку або збій сервера.
 */
export type MenuErrorCode = 'NETWORK' | 'NOT_FOUND' | 'READ_ONLY' | 'VALIDATION' | 'FORBIDDEN' | 'VERSION_CONFLICT';

export class MenuError extends Error {
  constructor(public readonly code: MenuErrorCode) {
    super(code);
  }
}

export interface MenuService {
  categories(): Promise<Category[]>;
  list(categoryId?: string): Promise<MenuItem[]>;
  get(id: string): Promise<MenuItem>;
  create(input: MenuItemInput): Promise<MenuItem>;
  update(id: string, patch: MenuItemPatch): Promise<MenuItem>;
}

/** Каса (підключення й імпорт меню). Лише заглушка: на сервері каси ще немає. */
export interface PosService {
  pos(): Promise<PosStatus>;
}

/** Обмеження з `MenuItemPatch`: назва 1–200 символів, ціна 1…10 000 000 копійок. */
export const MENU_NAME_MAX = 200;
export const MENU_PRICE_MAX_MINOR = 10_000_000;

/** Текст помилки збереження позиції для банера на екрані «Позиція меню». */
export function menuSaveErrorText(code: MenuErrorCode): string {
  switch (code) {
    case 'VERSION_CONFLICT':
      return 'Позицію щойно змінив хтось інший. Поверніться до меню й відкрийте її знову.';
    case 'VALIDATION':
      return 'Сервер не прийняв дані позиції. Перевірте назву, ціну й категорію.';
    case 'FORBIDDEN':
      return 'Немає доступу до цієї дії. Увійдіть під іншим обліковим записом.';
    case 'NOT_FOUND':
      return 'Позицію або категорію вже видалено. Поверніться до меню й оновіть його.';
    case 'READ_ONLY':
      return 'Назву й ціну позиції з каси змінюють у касі.';
    default:
      return 'Не вдалося зберегти. Перевірте звʼязок і спробуйте ще раз.';
  }
}

/** Заголовок і текст порожнього стану, коли меню чи позицію не вдалося завантажити. */
export function menuLoadError(code: MenuErrorCode, networkText: string): { icon: 'cloud_off' | 'error'; title: string; text: string } {
  if (code === 'FORBIDDEN') return { icon: 'error', title: 'Немає доступу', text: 'Меню доступне лише адміністратору. Увійдіть під іншим обліковим записом.' };
  if (code === 'NOT_FOUND') return { icon: 'error', title: 'Не знайдено', text: 'Цієї позиції вже немає в меню. Поверніться до меню й оновіть його.' };
  return { icon: 'cloud_off', title: 'Немає зв’язку', text: networkText };
}
