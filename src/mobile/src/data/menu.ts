/** Меню закладу — `GET /v1/venue/categories`, `/v1/venue/menu-items` (`docs/api/openapi.yaml`). */
import type { AllergenCode } from './types';

export interface Category {
  id: string;
  name: string;
}

/**
 * Позиція меню (`MenuItem`). `photo` — `photo_url` з API (у заглушці ще й вбудоване фото).
 * `source` — звідки позиція: з каси чи додана вручну.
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
  /** Лише для адміністратора: собівартість у копійках, `null` — невідома. У позиції з каси — лише читання. */
  cost_price_minor?: number | null;
  /** Лише для адміністратора: власна знижка позиції для лотів, % (10–90); `null` — діє знижка закладу. */
  discount_percent?: number | null;
}

/** Нова позиція (`MenuItemInput`). */
export type MenuItemInput = Pick<MenuItem, 'name' | 'category_id' | 'base_price_minor'> & Partial<Pick<MenuItem, 'allergens' | 'cost_price_minor' | 'discount_percent'>>;

/** Зміна позиції (`MenuItemPatch`): прочитана версія й лише змінювані поля. */
export type MenuItemPatch = Pick<MenuItem, 'version'> & Partial<Pick<MenuItem, 'name' | 'category_id' | 'base_price_minor' | 'allergens' | 'cost_price_minor' | 'discount_percent'>>;

/**
 * `VALIDATION` — 400, сервер не прийняв дані; `FORBIDDEN` — 403, немає доступу; `VERSION_CONFLICT` — позицію щойно
 * змінив хтось інший; `READ_ONLY` — лише заглушка (позиція з каси); `CATEGORY_NAME_TAKEN` — категорія з такою назвою вже є
 * (`409 CATEGORY_NAME_TAKEN`); `CATEGORY_NOT_EMPTY` — у категорії є позиції (`409 CATEGORY_NOT_EMPTY`);
 * `NETWORK` — немає звʼязку або збій сервера.
 */
export type MenuErrorCode = 'NETWORK' | 'NOT_FOUND' | 'READ_ONLY' | 'VALIDATION' | 'FORBIDDEN' | 'VERSION_CONFLICT' | 'CATEGORY_NAME_TAKEN' | 'CATEGORY_NOT_EMPTY';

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
  /** Видалити позицію (`DELETE /v1/venue/menu-items/{id}`); лоти з нею лишаються. */
  remove(id: string): Promise<void>;
  /** Категорії (`/v1/venue/categories`): назва обрізається від пробілів; видалити можна лише порожню. */
  createCategory(name: string): Promise<Category>;
  renameCategory(id: string, name: string): Promise<Category>;
  deleteCategory(id: string): Promise<void>;
}

/** Обмеження з `MenuItemPatch`: назва 1–200 символів, ціна 1…10 000 000 копійок. */
export const MENU_NAME_MAX = 200;
export const MENU_PRICE_MAX_MINOR = 10_000_000;

/** Текст збою будь-якого видалення — категорії, позиції, чернетки (таблиця текстів Figma «Тексти · категорії меню й видалення»). */
export const DELETE_FAILED_TEXT = 'Не вдалося видалити. Перевірте звʼязок і спробуйте ще раз.';

/** Текст помилки збереження позиції для банера на екрані «Позиція меню». */
export function menuSaveErrorText(code: MenuErrorCode): string {
  switch (code) {
    case 'VERSION_CONFLICT':
      return 'Позицію щойно змінив хтось інший. Поверніться до меню й відкрийте її знову.';
    case 'VALIDATION':
      return 'Не вдалося зберегти позицію. Перевірте назву, ціну й категорію.';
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
  return { icon: 'cloud_off', title: 'Немає звʼязку', text: networkText };
}
