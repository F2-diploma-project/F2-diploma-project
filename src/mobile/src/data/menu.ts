/** Меню закладу — `GET /v1/venue/categories`, `/v1/venue/menu-items` (`docs/api/openapi.yaml`). */
import type { AllergenCode } from './types';

export interface Category {
  id: string;
  name: string;
}

/**
 * Позиція меню (`MenuItem`). Поля `photo` і `source` є лише в заглушці: в API їх ще немає
 * (фото — як у лотів; `source` — звідки позиція: з каси чи додана вручну).
 */
export interface MenuItem {
  id: string;
  name: string;
  category_id: string;
  base_price_minor: number;
  allergens: AllergenCode[];
  created_at: string;
  updated_at: string;
  photo: number | string | null;
  source: 'pos' | 'manual';
}

/** Нова позиція (`MenuItemInput`). */
export type MenuItemInput = Pick<MenuItem, 'name' | 'category_id' | 'base_price_minor'> & { allergens?: MenuItem['allergens'] };

/** Зміна позиції (`MenuItemPatch`): лише змінювані поля. */
export type MenuItemPatch = Partial<Pick<MenuItem, 'name' | 'category_id' | 'base_price_minor' | 'allergens'>>;

/** Стан підключення каси. В API ще немає — лише заглушка для екранів «Меню» й «Налаштування». */
export interface PosStatus {
  connected: boolean;
  provider: 'Poster' | 'Syrve' | null;
  /** Час щоденного імпорту залишків, «20:00». */
  import_time: string | null;
  /** За скільки хвилин до закриття закладу запускається імпорт. */
  import_before_close_min: number | null;
}

export type MenuErrorCode = 'NETWORK' | 'NOT_FOUND' | 'READ_ONLY' | 'VALIDATION';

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
  pos(): Promise<PosStatus>;
}

/** Обмеження з `MenuItemPatch`: назва 1–200 символів, ціна 1…10 000 000 копійок. */
export const MENU_NAME_MAX = 200;
export const MENU_PRICE_MAX_MINOR = 10_000_000;
