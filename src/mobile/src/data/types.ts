/** Статус лота закладу — як `VenueLotStatus` у `docs/api/openapi.yaml`. */
export type VenueLotStatus = 'draft' | 'active' | 'sold_out' | 'withdrawn';

/** Коди алергенів (масив рядків `Allergens` в API). */
/**
 * Фото, як його показує `Image`: вбудоване (число), звичайна адреса або службова адреса API з токеном
 * (фото пакунка сюрпризу, PRD 4.4: його віддає лише сервер закладу).
 */
export type PhotoSource = number | string | { uri: string; headers: Record<string, string> };

export type AllergenCode = 'gluten' | 'nuts' | 'milk' | 'eggs' | 'soy' | 'fish';

/**
 * Лот, як його бачить персонал. Поля відповідають `VenueLot` з API;
 * `regular_price_minor` — ціна позиції меню (`menu_item_id` → `MenuItem.base_price_minor`),
 * від неї рахується знижка.
 */
export interface StaffLot {
  id: string;
  name: string;
  /** Опис лота (у сюрпризу — необовʼязковий текст закладу). */
  description?: string | null;
  base_price_minor: number;
  regular_price_minor: number | null;
  quantity: number;
  unit: 'pcs' | 'sets' | 'portions';
  /** Початок видачі; у лотів із розпізнавання тестова заглушка його не задає. */
  pickup_from?: string;
  pickup_to: string;
  status: VenueLotStatus;
  is_bundle: boolean;
  bundle_items?: { name: string; quantity: number }[];
  /** Лот-сюрприз (PRD 4): склад прихований від покупця; немає — звичайний лот. */
  is_surprise?: boolean;
  /** Сюрприз: орієнтовна вартість вмісту, категорія-підказка, позиції меню й чи введено значення вручну. */
  estimated_value_minor?: number;
  surprise_hint?: string;
  menu_item_ids?: string[];
  estimated_value_manual?: boolean;
  price_manual?: boolean;
  allergens: AllergenCode[];
  version: number;
  photo: PhotoSource | null;
  note?: string;
  /** Ціна нижча за поріг «Не в збиток» (собівартість + мінімальна націнка) — лише підказка, ціна зберігається. */
  below_cost?: boolean;
  /** Лише для адміністратора: поріг «Не в збиток» у копійках; `null` — немає позиції меню чи собівартості. */
  price_floor_minor?: number | null;
  /** «Знижка до закриття» (PRD 6): перемикач лота; немає — сюрприз чи заглушка без цієї функції. */
  closing_discount?: boolean;
  /** Застосований крок, %; наступна нижча ціна й коли вона настане. */
  closing_discount_percent?: number | null;
  next_price_minor?: number | null;
  next_price_at?: string | null;
}

/** Зміна лота (`UpdateLotRequest`): версія обовʼязкова для оптимістичного блокування. */
export interface LotPatch {
  version: number;
  name?: string;
  base_price_minor?: number;
  quantity?: number;
  pickup_from?: string;
  pickup_to?: string;
  allergens?: AllergenCode[];
  closing_discount?: boolean;
}

/** Створення лота (`CreateLotRequest`); `bundle_items` — для смарт-бандла. */
export interface LotCreate {
  name: string;
  base_price_minor: number;
  regular_price_minor?: number | null;
  quantity: number;
  pickup_from?: string;
  pickup_to: string;
  allergens?: AllergenCode[];
  bundle_items?: { name: string; quantity: number }[];
  photo?: number | string | null;
}

export type LotErrorCode = 'VERSION_CONFLICT' | 'INVALID_STATE' | 'NOT_FOUND' | 'VALIDATION' | 'FORBIDDEN' | 'LOT_HAS_ORDERS' | 'INVALID_IMAGE' | 'IMAGE_TOO_LARGE' | 'LOT_NOT_DRAFT' | 'NETWORK';

export class LotError extends Error {
  constructor(public readonly code: LotErrorCode) {
    super(code);
  }
}

/** Підказка системи для майстра сюрпризу (`SurpriseQuote`). */
export interface SurpriseQuote {
  estimated_value_minor: number;
  suggested_price_minor: number | null;
  discount_percent: number;
  allergens: AllergenCode[];
  menu_items_without_allergens: string[];
  /** Лише адміністратор: поріг «Не в збиток» пакунка — сума порогів позицій (рішення Марії 2026-12-23); `null` — собівартість невідома. */
  price_floor_minor?: number | null;
}

/** Новий сюрприз (`CreateSurpriseRequest`): не передані вартість і ціна — підказка системи. */
export interface SurpriseCreate {
  surprise_hint: string;
  description?: string | null;
  menu_item_ids: string[];
  estimated_value_minor?: number;
  base_price_minor?: number;
  quantity: number;
  pickup_from: string;
  pickup_to: string;
}

/** Зміна сюрпризу (`UpdateSurpriseRequest`); версія обовʼязкова. */
export type SurprisePatch = { version: number } & Partial<Omit<SurpriseCreate, 'pickup_from' | 'pickup_to'> & { pickup_from: string; pickup_to: string }>;

/** Фото з камери чи галереї для завантаження. */
export interface PhotoFile {
  uri: string;
  mimeType: string;
}

export interface LotsService {
  list(status: VenueLotStatus): Promise<StaffLot[]>;
  counts(): Promise<Record<VenueLotStatus, number>>;
  get(lotId: string): Promise<StaffLot>;
  create(input: LotCreate): Promise<StaffLot>;
  update(lotId: string, patch: LotPatch): Promise<StaffLot>;
  publish(lotId: string): Promise<StaffLot>;
  unpublish(lotId: string): Promise<void>;
  quoteSurprise(menuItemIds: string[]): Promise<SurpriseQuote>;
  createSurprise(input: SurpriseCreate): Promise<StaffLot>;
  updateSurprise(lotId: string, patch: SurprisePatch): Promise<StaffLot>;
  /** Фото пакунка: лише замінити (PRD 4.14.4). */
  uploadPhoto(lotId: string, photo: PhotoFile): Promise<StaffLot>;
  /** Видалити чернетку (`DELETE /v1/venue/lots/{id}`); не чернетку сервер не видаляє — `LOT_NOT_DRAFT`. */
  remove(lotId: string): Promise<void>;
}
