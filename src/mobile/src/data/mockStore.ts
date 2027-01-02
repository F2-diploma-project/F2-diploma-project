import { surpriseQuote } from './surprise';
import { LotError, type LotsService, type StaffLot, type VenueLotStatus } from './types';
import type { BundleSuggestion, PickedImage, RecognitionItem, RecognitionJob, RecognitionService } from './recognition';
import type { Me, ProfileService } from './profile';
import { isLate, PickupError, type OrderPreview, type PickupRef, type PickupService, type Redemption } from './pickup';
import { OrdersError, type OrdersService, type VenueOrder } from './orders';
import { MenuError, type Category, type MenuItem, type MenuService } from './menu';
import { PosError, type PosConnection, type PosImportRun, type PosService } from './pos';
import { isValidDiscount, PRICING_DEFAULTS, PricingError, validatePricing, type PricingService, type PricingSettings } from './pricing';
import { addDays, isoDate, JOURNAL_MAX_DAYS, PERIOD_DAYS, TREND_MAX_DAYS, type AnalyticsService, type SaleRecord, type SaleState, type ShiftReportItem, type TrendPoint } from './analytics';
import { ANONYMIZED_LOGIN_PREFIX, ANONYMIZED_NAME, StaffError, validateCashier, type Staff, type StaffService } from './staff';
import { fingerprintOf } from './offline/check';

/** Заклад заглушки: копія даних без звʼязку зберігається окремо для кожного закладу (PRD 8). */
const MOCK_VENUE_ID = '8a3f2c1d-4b5e-4f60-9a71-0c2d3e4f5a6b';

/** Спільне сховище заглушки: лоти, завдання розпізнавання. Замінюється на клієнт API. */
const at = (h: number, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

const P = {
  croissant: require('../../assets/photos/croissant_b.jpg'),
  set: require('../../assets/photos/set.jpg'),
  quiche: require('../../assets/photos/quiche_a.jpg'),
  bread: require('../../assets/photos/bread.jpg'),
  syrtea: require('../../assets/photos/syrtea.jpg'),
  syrnyk: require('../../assets/photos/syrnyk.jpg'),
  coffee: require('../../assets/photos/coffee.jpg'),
  lemonade: require('../../assets/photos/lemonade.jpg'),
};

export const FIXTURE_LOTS: StaffLot[] = [
  { id: 'lot-croissant', name: 'Круасан з мигдалем', base_price_minor: 4500, regular_price_minor: 9500, quantity: 3, unit: 'pcs', pickup_from: at(18), pickup_to: at(21), status: 'active', is_bundle: false, allergens: ['gluten', 'nuts', 'milk'], below_cost: false, version: 1, photo: P.croissant },
  { id: 'lot-set-coffee', name: 'Сет «Круасан + кава»', base_price_minor: 7900, regular_price_minor: 14000, quantity: 2, unit: 'sets', pickup_from: at(18), pickup_to: at(21), status: 'active', is_bundle: true, bundle_items: [{ name: 'Круасан з мигдалем', quantity: 1 }, { name: 'Кава фільтр', quantity: 1 }], allergens: ['gluten', 'milk'], below_cost: false, version: 1, photo: P.set },
  { id: 'lot-quiche', name: 'Кіш зі шпинатом', base_price_minor: 6000, regular_price_minor: 12000, quantity: 1, unit: 'pcs', pickup_from: at(18), pickup_to: at(21), status: 'active', is_bundle: false, allergens: ['gluten', 'eggs', 'milk'], below_cost: false, version: 1, photo: P.quiche },
  { id: 'lot-bread', name: 'Багет житній', base_price_minor: 2500, regular_price_minor: 4800, quantity: 4, unit: 'pcs', pickup_from: at(18), pickup_to: at(21), status: 'active', is_bundle: false, allergens: ['gluten'], below_cost: false, version: 1, photo: P.bread },
  { id: 'lot-syrnyk', name: 'Сирник із родзинками', base_price_minor: 4000, regular_price_minor: 8000, quantity: 2, unit: 'pcs', pickup_from: at(18), pickup_to: at(21), status: 'draft', is_bundle: false, allergens: ['milk', 'eggs'], below_cost: false, version: 1, photo: P.syrtea },
  { id: 'lot-set-tea', name: 'Сет «Сирник + чай»', base_price_minor: 6500, regular_price_minor: 11500, quantity: 2, unit: 'sets', pickup_from: at(18), pickup_to: at(21), status: 'draft', is_bundle: true, bundle_items: [{ name: 'Сирник із родзинками', quantity: 1 }, { name: 'Чай', quantity: 1 }], allergens: ['milk', 'eggs'], below_cost: false, version: 1, photo: P.syrnyk, note: 'Запропонований набір' },
  { id: 'lot-coffee-sold', name: 'Кава фільтр', base_price_minor: 3000, regular_price_minor: 5500, quantity: 0, unit: 'portions', pickup_from: at(18), pickup_to: at(21), status: 'sold_out', is_bundle: false, allergens: [], below_cost: false, version: 1, photo: P.coffee },
];

/** Що «бачить» Vision на тестовому фото вітрини. */
export const FIXTURE_RECOGNITION = {
  items: [
    { name: 'Круасан з мигдалем', menuItemId: 'menu-croissant', quantity: 3, confidence: 0.94, price: 4500, regular: 9500, photo: P.croissant, allergens: ['gluten', 'nuts', 'milk'], box: { x: 0.05, y: 0.05, width: 0.45, height: 0.45 } },
    { name: 'Сирник із родзинками', menuItemId: 'menu-syrnyk', quantity: 2, confidence: 0.88, price: 4000, regular: 8000, photo: P.syrtea, allergens: ['milk', 'eggs'], box: { x: 0.5, y: 0.05, width: 0.45, height: 0.45 } },
    { name: 'Кава фільтр', menuItemId: 'menu-coffee', quantity: 6, confidence: 0.81, price: 3000, regular: 5500, photo: P.coffee, allergens: [], box: { x: 0.05, y: 0.5, width: 0.45, height: 0.45 } },
    { name: 'Булочка з корицею', menuItemId: null, quantity: 4, confidence: 0.58, price: 3500, regular: 6500, photo: null, allergens: ['gluten', 'milk'], box: { x: 0.5, y: 0.5, width: 0.45, height: 0.45 } },
  ],
  bundle: { name: 'Сет «Круасан + кава»', items: [{ name: 'Круасан з мигдалем', quantity: 1 }, { name: 'Кава фільтр', quantity: 1 }], quantity: 3, price_minor: 6900, regular_price_minor: 15000 } as BundleSuggestion,
} as const;

export const FIXTURE_CATEGORIES: Category[] = [
  { id: 'cat-bakery', name: 'Випічка' },
  { id: 'cat-drinks', name: 'Напої' },
  { id: 'cat-sets', name: 'Набори' },
];

const created = '2026-11-01T09:00:00.000Z';
const item = (id: string, name: string, category_id: string, price: number, allergens: MenuItem['allergens'], photo: number | null, source: MenuItem['source'] = 'pos', cost: number | null = null, discount: number | null = null): MenuItem => ({
  id, name, category_id, base_price_minor: price, allergens, version: 1, created_at: created, updated_at: created, photo, source, cost_price_minor: cost, discount_percent: discount,
});

/** Позиції меню закладу (ціни — звичайні, без знижки; від них рахується знижка лотів). */
export const FIXTURE_MENU: MenuItem[] = [
  item('menu-croissant', 'Круасан з мигдалем', 'cat-bakery', 9500, ['gluten', 'nuts', 'milk'], P.croissant, 'pos', 3800, 30),
  item('menu-syrnyk', 'Сирник із родзинками', 'cat-bakery', 8000, ['milk', 'eggs'], P.syrtea),
  item('menu-quiche', 'Кіш зі шпинатом', 'cat-bakery', 12000, ['gluten', 'eggs', 'milk'], P.quiche),
  item('menu-bread', 'Багет житній', 'cat-bakery', 4800, ['gluten'], P.bread),
  item('menu-lemonade', 'Лимонад домашній', 'cat-drinks', 6500, [], P.lemonade, 'manual'),
  item('menu-coffee', 'Кава фільтр', 'cat-drinks', 5500, [], P.coffee),
  item('menu-set-coffee', 'Сет «Круасан + кава»', 'cat-sets', 14000, ['gluten', 'milk'], P.set),
  item('menu-set-tea', 'Сет «Сирник + чай»', 'cat-sets', 11500, ['milk', 'eggs'], P.syrnyk),
];

/** Облікові записи закладу (`GET /v1/venue/staff`). Не справжні люди. */
export const FIXTURE_STAFF: Staff[] = [
  { id: 'staff-admin.maria', login: 'admin.maria', display_name: 'Марія Гнатюк', role: 'admin', is_active: true, created_at: '2026-10-01T09:00:00.000Z' },
  { id: 'staff-cashier.olena', login: 'cashier.olena', display_name: 'Олена Коваль', role: 'cashier', is_active: true, created_at: '2026-10-02T09:00:00.000Z' },
  { id: 'staff-cashier.anna', login: 'cashier.anna', display_name: 'Анна Мельник', role: 'cashier', is_active: true, created_at: '2026-10-05T09:00:00.000Z' },
  { id: 'staff-cashier.ihor', login: 'cashier.ihor', display_name: 'Ігор Савчук', role: 'cashier', is_active: false, created_at: '2026-10-09T09:00:00.000Z' },
];

/** Виторг за днем тижня (₴, неділя — 0) для тестової динаміки; усі тижні до поточного — на 15 % слабші. */
/** Продажі одного дня в журналі заглушки: назва, фото, кількість, ціна (коп.), час покупки, стан. */
type SaleSeed = [string, keyof typeof P, number, number, string, SaleState];
const TODAY_SALES: SaleSeed[] = [
  ['Сирник із родзинками', 'syrtea', 3, 2000, '19:42', 'awaiting'],
  ['Круасан з мигдалем', 'croissant', 1, 4500, '18:15', 'not_picked_up'],
  ['Круасан з мигдалем', 'croissant', 2, 4500, '17:58', 'redeemed'],
  ['Сет «Круасан + кава»', 'set', 2, 6900, '16:30', 'redeemed'],
];
const EARLIER_SALES: SaleSeed[] = [
  ['Круасан з мигдалем', 'croissant', 1, 4500, '20:05', 'not_picked_up'],
  ['Круасан з мигдалем', 'croissant', 2, 4500, '18:40', 'redeemed'],
  ['Багет житній', 'bread', 2, 2500, '17:30', 'redeemed'],
];

/** Звіт за зміну заглушки: позиції дня (сьогодні — одна ще в продажу). */
const SHIFT_SEED: Omit<ShiftReportItem, 'lot_id' | 'pickup_from' | 'pickup_to'>[] = [
  { lot_name: 'Круасан з мигдалем', photo_url: P.croissant, pickup_ended: true, withdrawn: false, is_surprise: false, offered: 10, sold: 6, redeemed: 4, not_picked_up: 2, unsold: 4, on_sale: 0, sold_minor: 30000, unsold_minor: 20000 },
  { lot_name: 'Багет житній', photo_url: P.bread, pickup_ended: false, withdrawn: false, is_surprise: false, offered: 3, sold: 1, redeemed: 0, not_picked_up: 0, unsold: 0, on_sale: 2, sold_minor: 4000, unsold_minor: 0 },
];

const WEEKDAY_REVENUE = [1500, 1300, 1700, 1100, 2200, 2600, 1900];

const token = (seed: string) => `${seed}${'_'.repeat(43)}`.slice(0, 43);
const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

/** Тестові замовлення для «Видачі»: код під QR і вміст QR (токен). Час рахується від моменту запуску. */
export const FIXTURE_ORDERS = {
  awaiting: { code: 'K7Q-4M2', token: token('qrAwaitingK7Q4M2'), lot_name: 'Сет «Круасан + кава»', photo: P.set, quantity: 2, unit_price_minor: 6900, pickupFromMin: -60, pickupToMin: 120, redeemedMin: null },
  late: { code: 'L8T-3P5', token: token('qrLateL8T3P5'), lot_name: 'Кіш зі шпинатом', photo: P.quiche, quantity: 1, unit_price_minor: 6000, pickupFromMin: -240, pickupToMin: -45, redeemedMin: null },
  redeemed: { code: 'R2D-9X4', token: token('qrRedeemedR2D9X4'), lot_name: 'Круасан з мигдалем', photo: P.croissant, quantity: 3, unit_price_minor: 4500, pickupFromMin: -120, pickupToMin: 90, redeemedMin: -25 },
} as const;

export interface MockOptions {
  lots?: StaffLot[];
  delayMs?: number;
  fail?: boolean;
  /** Розпізнавання: `ok` — позиції знайдено, `empty` — нічого не знайдено. */
  recognition?: 'ok' | 'empty';
  /** Скільки опитувань завдання проходить до результату. */
  processingPolls?: number;
  /** Ліміт запитів із кодом підтвердження за хвилину (як у API — 10). */
  codeAttemptsPerMinute?: number;
  /** Каса: `connected` — Poster підключено; `none` — каси немає, меню порожнє. */
  pos?: 'connected' | 'none';
  /** Продажі для аналітики: `ok` — є; `none` — ще не було жодного. */
  sales?: 'ok' | 'none';
  /** Поточний час (для тестів аналітики). */
  now?: () => Date;
  /** Персонал: `ok` — три касири; `none` — лише адміністратор. */
  staff?: 'ok' | 'none';
}

export function createMockBackend({ lots = FIXTURE_LOTS, delayMs = 400, fail = false, recognition = 'ok', processingPolls = 2, codeAttemptsPerMinute = 10, pos = 'connected', sales = 'ok', now = () => new Date(), staff = 'ok' }: MockOptions = {}) {
  let data: StaffLot[] = lots.map((l) => ({ ...l }));
  const jobs = new Map<string, { job: RecognitionJob; polls: number; photo: string | number | null }>();
  let seq = 0;
  const wait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new LotError('NETWORK')) : resolve()), delayMs));
  const find = (id: string) => {
    const lot = data.find((l) => l.id === id);
    if (!lot) throw new LotError('NOT_FOUND');
    return lot;
  };
  const save = (lot: StaffLot) => {
    data = data.map((l) => (l.id === lot.id ? lot : l));
    return { ...lot };
  };
  const createLot = (input: Partial<StaffLot> & Pick<StaffLot, 'name' | 'base_price_minor' | 'quantity' | 'pickup_to'>): StaffLot => {
    const lot: StaffLot = {
      id: `lot-new-${++seq}`, regular_price_minor: null, unit: input.bundle_items ? 'sets' : 'pcs', status: 'draft', is_bundle: Boolean(input.bundle_items),
      // `below_cost` сервер віддає завжди; без звʼязку з позицією меню порога немає — false.
      allergens: [], version: 1, photo: null, below_cost: false, ...input,
    };
    data = [lot, ...data];
    return { ...lot };
  };

  const lotsService: LotsService = {
    async list(status: VenueLotStatus) {
      await wait();
      return data.filter((l) => l.status === status).map((l) => ({ ...l }));
    },
    async counts() {
      await wait();
      const c: Record<VenueLotStatus, number> = { draft: 0, active: 0, sold_out: 0, withdrawn: 0 };
      for (const l of data) c[l.status] += 1;
      return c;
    },
    async get(id) {
      await wait();
      return { ...find(id) };
    },
    async create(input) {
      await wait();
      return createLot({ ...input, allergens: input.allergens ?? [] });
    },
    async update(id, patch) {
      await wait();
      const lot = find(id);
      if (patch.version !== lot.version) throw new LotError('VERSION_CONFLICT');
      const { version: _v, ...rest } = patch;
      return save({ ...lot, ...rest, note: undefined, version: lot.version + 1 });
    },
    async publish(id) {
      await wait();
      const lot = find(id);
      if (lot.status !== 'draft') throw new LotError('INVALID_STATE');
      return save({ ...lot, status: 'active', note: undefined, version: lot.version + 1 });
    },
    // Як на сервері (#120): видаляється лише чернетка; опублікований, знятий чи проданий лот — LOT_NOT_DRAFT.
    async remove(id) {
      await wait();
      if (find(id).status !== 'draft') throw new LotError('LOT_NOT_DRAFT');
      data = data.filter((l) => l.id !== id);
    },
    async unpublish(id) {
      await wait();
      const lot = find(id);
      if (lot.status !== 'active') throw new LotError('INVALID_STATE');
      // Як на сервері: лот, на який уже є замовлення, можна лише зняти з продажу.
      if (Object.values(FIXTURE_ORDERS).some((o) => o.lot_name === lot.name)) throw new LotError('LOT_HAS_ORDERS');
      save({ ...lot, status: 'draft', version: lot.version + 1 });
    },
    // Сюрприз — як на сервері: підказка з позицій меню заглушки, назва «Сюрприз · <категорія>», алергени — обʼєднання.
    async quoteSurprise(ids) {
      await wait();
      return surpriseQuote(surpriseItems(ids), pricing.lot_discount_percent, pricing.min_markup_percent);
    },
    async createSurprise(input) {
      await wait();
      const items = surpriseItems(input.menu_item_ids);
      const quote = surpriseQuote(items, pricing.lot_discount_percent, pricing.min_markup_percent);
      const value = input.estimated_value_minor ?? quote.estimated_value_minor;
      const price = input.base_price_minor ?? quote.suggested_price_minor;
      if (price === null || price < 100 || price >= value) throw new LotError('VALIDATION');
      return createLot({
        name: `Сюрприз · ${input.surprise_hint}`,
        base_price_minor: price,
        quantity: input.quantity,
        pickup_from: input.pickup_from,
        pickup_to: input.pickup_to,
        allergens: quote.allergens,
        is_surprise: true,
        surprise_hint: input.surprise_hint,
        ...(input.description ? { description: input.description } : {}),
        estimated_value_minor: value,
        menu_item_ids: [...input.menu_item_ids],
        estimated_value_manual: input.estimated_value_minor !== undefined,
        price_manual: input.base_price_minor !== undefined,
        below_cost: quote.price_floor_minor != null && price < quote.price_floor_minor,
      });
    },
    async updateSurprise(id, patch) {
      await wait();
      const lot = find(id);
      if (!lot.is_surprise) throw new LotError('VALIDATION');
      if (patch.version !== lot.version) throw new LotError('VERSION_CONFLICT');
      const ids = patch.menu_item_ids ?? lot.menu_item_ids ?? [];
      const quote = surpriseQuote(surpriseItems(ids), pricing.lot_discount_percent, pricing.min_markup_percent);
      const valueManual = patch.estimated_value_minor !== undefined || lot.estimated_value_manual === true;
      const priceManual = patch.base_price_minor !== undefined || lot.price_manual === true;
      const value = patch.estimated_value_minor ?? (valueManual ? (lot.estimated_value_minor ?? quote.estimated_value_minor) : quote.estimated_value_minor);
      const price = patch.base_price_minor ?? (priceManual ? lot.base_price_minor : quote.suggested_price_minor);
      if (price === null || price < 100 || price >= value) throw new LotError('VALIDATION');
      const hint = patch.surprise_hint ?? lot.surprise_hint ?? '';
      return save({
        ...lot,
        name: `Сюрприз · ${hint}`,
        surprise_hint: hint,
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        base_price_minor: price,
        estimated_value_minor: value,
        estimated_value_manual: valueManual,
        price_manual: priceManual,
        below_cost: quote.price_floor_minor != null && price < quote.price_floor_minor,
        menu_item_ids: [...ids],
        allergens: quote.allergens,
        ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
        ...(patch.pickup_from !== undefined ? { pickup_from: patch.pickup_from } : {}),
        ...(patch.pickup_to !== undefined ? { pickup_to: patch.pickup_to } : {}),
        version: lot.version + 1,
      });
    },
    async uploadPhoto(id, photo) {
      await wait();
      const lot = find(id);
      // Як на сервері: власне фото — у сюрпризу й лота поза меню, у чернетці чи на продажу.
      if (lot.status !== 'draft' && lot.status !== 'active') throw new LotError('INVALID_STATE');
      return save({ ...lot, photo: photo.uri });
    },
  };
  // Позиції меню заглушки за id; чужих тут немає, тож невідомий id — як 404 сервера.
  const surpriseItems = (ids: readonly string[]) =>
    ids.map((id) => {
      const item = menu.find((m) => m.id === id);
      if (!item) throw new LotError('NOT_FOUND');
      return item;
    });

  const recognitionService: RecognitionService = {
    async createJob(image: PickedImage) {
      await wait();
      const id = `job-${++seq}`;
      jobs.set(id, { job: { id, status: 'queued', attempts: 0, error_code: null, items: [], created_at: new Date().toISOString(), finished_at: null }, polls: 0, photo: image.uri });
      return { job_id: id };
    },
    async getJob(jobId) {
      await wait();
      const entry = jobs.get(jobId);
      if (!entry) throw new LotError('NOT_FOUND');
      entry.polls += 1;
      if (entry.polls <= processingPolls) {
        entry.job = { ...entry.job, status: entry.polls === 1 ? 'queued' : 'processing' };
      } else if (entry.job.status === 'queued' || entry.job.status === 'processing') {
        if (recognition === 'empty') {
          entry.job = { ...entry.job, status: 'failed', error_code: 'EMPTY_RESULT', finished_at: new Date().toISOString() };
        } else {
          const items: RecognitionItem[] = FIXTURE_RECOGNITION.items.map((it, i) => {
            const auto = it.confidence >= 0.7;
            const lot = auto
              ? createLot({ name: it.name, base_price_minor: it.price, regular_price_minor: it.regular, quantity: it.quantity, pickup_to: at(21), photo: it.photo, allergens: [...it.allergens] as StaffLot['allergens'], unit: it.name.startsWith('Кава') ? 'portions' : 'pcs' })
              : null;
            return { id: `${jobId}-item-${i + 1}`, position: i + 1, name: it.name, quantity: it.quantity, confidence: it.confidence, review_status: auto ? 'auto_accepted' : 'pending_review', lot_id: lot?.id ?? null, menu_item_id: it.menuItemId, box: it.box };
          });
          const pending = items.some((i) => i.review_status === 'pending_review');
          entry.job = { ...entry.job, status: pending ? 'needs_review' : 'completed', items, finished_at: pending ? null : new Date().toISOString(), bundle_suggestion: FIXTURE_RECOGNITION.bundle };
        }
      }
      return { ...entry.job, items: entry.job.items.map((i) => ({ ...i })) };
    },
    async review(jobId, itemId, decision, fix) {
      await wait();
      const entry = jobs.get(jobId);
      if (!entry) throw new LotError('NOT_FOUND');
      const item = entry.job.items.find((i) => i.id === itemId);
      if (!item) throw new LotError('NOT_FOUND');
      const source = FIXTURE_RECOGNITION.items[item.position - 1];
      let next: RecognitionItem;
      if (decision === 'accept') {
        const name = fix?.name ?? item.name;
        const quantity = fix?.quantity ?? item.quantity;
        const lot = createLot({ name, base_price_minor: fix?.base_price_minor ?? source.price, regular_price_minor: source.regular, quantity, pickup_to: at(21), photo: source.photo, allergens: [...source.allergens] as StaffLot['allergens'] });
        next = { ...item, name, quantity, review_status: 'accepted', lot_id: lot.id };
      } else {
        next = { ...item, review_status: 'rejected' };
      }
      const items = entry.job.items.map((i) => (i.id === itemId ? next : i));
      entry.job = { ...entry.job, items, status: items.some((i) => i.review_status === 'pending_review') ? 'needs_review' : 'completed' };
      return { ...next };
    },
    photoOf(jobId) {
      return jobs.get(jobId)?.photo ?? null;
    },
  };

  const orders: (OrderPreview & { token: string })[] = Object.values(FIXTURE_ORDERS).map((o, i) => ({
    order_id: `order-${i + 1}`,
    confirmation_code: o.code,
    token: o.token,
    lot_name: o.lot_name,
    photo: o.photo,
    is_surprise: false,
    surprise_hint: null,
    quantity: o.quantity,
    unit_price_minor: o.unit_price_minor,
    total_minor: o.unit_price_minor * o.quantity,
    currency: 'UAH',
    pickup_from: minutesFromNow(o.pickupFromMin),
    pickup_to: minutesFromNow(o.pickupToMin),
    status: o.redeemedMin === null ? 'awaiting_pickup' : 'picked_up',
    redeemed_at: o.redeemedMin === null ? null : minutesFromNow(o.redeemedMin),
  }));
  const codeAttempts: number[] = [];
  const pickupWait = () =>
    new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new PickupError('NETWORK')) : resolve()), delayMs));
  const findOrder = (ref: PickupRef) => {
    if ('confirmation_code' in ref) {
      const now = Date.now();
      while (codeAttempts.length && now - codeAttempts[0] > 60_000) codeAttempts.shift();
      if (codeAttempts.length >= codeAttemptsPerMinute) throw new PickupError('RATE_LIMITED');
      codeAttempts.push(now);
    }
    const order = orders.find((o) => ('token' in ref ? o.token === ref.token : o.confirmation_code === ref.confirmation_code));
    if (!order) throw new PickupError('TOKEN_NOT_FOUND');
    return order;
  };
  const preview = ({ token: _token, ...rest }: OrderPreview & { token: string }): OrderPreview => ({ ...rest });

  /** Відповіді на вже прийняті ключі дій (`client_action_id`). */
  const actionResults = new Map<string, Redemption>();
  const pickupService: PickupService = {
    async lookup(ref) {
      await pickupWait();
      return preview(findOrder(ref));
    },
    async redeem(ref, { allowLate = false, clientActionId } = {}) {
      await pickupWait();
      // Той самий ключ дії — та сама відповідь, як на сервері (PRD 8, FR-8.17).
      const repeated = clientActionId === undefined ? undefined : actionResults.get(clientActionId);
      if (repeated) return repeated;
      const order = findOrder(ref);
      if (order.status === 'picked_up') throw new PickupError('TOKEN_ALREADY_USED', order.redeemed_at);
      const late = isLate(order);
      if (late && !allowLate) throw new PickupError('TOKEN_EXPIRED');
      order.status = 'picked_up';
      order.redeemed_at = new Date().toISOString();
      const result: Redemption = { order_id: order.order_id, confirmation_code: order.confirmation_code, lot_name: order.lot_name, quantity: order.quantity, redeemed_at: order.redeemed_at, late };
      if (clientActionId !== undefined) actionResults.set(clientActionId, result);
      return result;
    },
  };

  /** Замовлення для персоналу: та сама вибірка, що й у сервера (`GET /v1/venue/orders`), без коду й токена. */
  const venueOrder = (o: OrderPreview & { token: string }): VenueOrder => ({
    order_id: o.order_id,
    lot_name: o.lot_name,
    photo: o.photo,
    quantity: o.quantity,
    unit_price_minor: o.unit_price_minor,
    total_minor: o.total_minor,
    currency: o.currency,
    pickup_from: o.pickup_from,
    pickup_to: o.pickup_to,
    purchased_at: o.pickup_from,
    status: o.status,
    redeemed_at: o.redeemed_at,
    refunded_at: null,
    today: true,
    expired: new Date(o.pickup_to).getTime() <= Date.now(),
    // Відбитки для видачі без звʼязку рахує `withCheck` (PRD 8): це асинхронний SHA-256.
    offline_check: null,
  });
  /** Як на сервері: відбитки лише для сьогоднішніх замовлень, що чекають видачі (FR-8.6). */
  const withCheck = async (o: OrderPreview & { token: string }): Promise<VenueOrder> => ({
    ...venueOrder(o),
    offline_check:
      o.status === 'awaiting_pickup'
        ? { code: await fingerprintOf(o.order_id, { confirmation_code: o.confirmation_code }), qr: await fingerprintOf(o.order_id, { token: o.token }) }
        : null,
  });
  const ordersWait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new OrdersError('NETWORK')) : resolve()), delayMs));
  const refundedAt: Record<string, string> = {};
  const ordersService: OrdersService = {
    async list() {
      await ordersWait();
      return (await Promise.all(orders.filter((o) => o.status === 'awaiting_pickup').map(withCheck))).sort((a, b) => Number(a.expired) - Number(b.expired) || a.pickup_from.localeCompare(b.pickup_from));
    },
    async get(orderId) {
      await ordersWait();
      const order = orders.find((o) => o.order_id === orderId);
      if (!order) throw new OrdersError('NOT_FOUND');
      return { ...venueOrder(order), ...(refundedAt[orderId] ? { status: 'refunded' as const, refunded_at: refundedAt[orderId] } : {}) };
    },
    async retryReceipt() {
      await ordersWait();
      // У заглушці чеків немає: повторювати нічого.
      throw new OrdersError('NOT_RETRYABLE');
    },
    async refund(orderId) {
      await ordersWait();
      const order = orders.find((o) => o.order_id === orderId);
      if (!order) throw new OrdersError('NOT_FOUND');
      if (refundedAt[orderId]) throw new OrdersError('ALREADY_REFUNDED');
      refundedAt[orderId] = new Date().toISOString();
      return { ...venueOrder(order), status: 'refunded', refunded_at: refundedAt[orderId] };
    },
    async simulateNew() {
      const base = orders[orders.length % Object.keys(FIXTURE_ORDERS).length];
      const n = orders.length + 1;
      orders.push({
        ...base,
        order_id: `order-${n}`,
        confirmation_code: `SIM${String(n).padStart(3, '0')}`,
        token: `sim-token-${n}`,
        quantity: 1,
        total_minor: base.unit_price_minor,
        pickup_from: minutesFromNow(30),
        pickup_to: minutesFromNow(120),
        status: 'awaiting_pickup',
        redeemed_at: null,
      });
    },
  };

  const people: Record<string, { name: string; role: Me['staff']['role'] }> = {
    'cashier.olena': { name: 'Олена Коваль', role: 'cashier' },
    'admin.maria': { name: 'Марія Гнатюк', role: 'admin' },
    'owner.khlib': { name: 'Оксана Мельник', role: 'owner' },
  };
  const profileService: ProfileService = {
    async me(login) {
      await wait();
      const p = people[login] ?? { name: login, role: 'cashier' };
      return { staff: { id: `staff-${login}`, login, display_name: p.name, role: p.role }, venue: { id: MOCK_VENUE_ID, name: 'Пекарня «Жито»', photo: P.bread, timezone: 'Europe/Kyiv' } };
    },
    async today() {
      await wait();
      // Заглушка: «сьогодні» = поточний стан тестових даних (опубліковані лоти й видані замовлення).
      return {
        date: new Date().toISOString().slice(0, 10),
        published_lots: data.filter((l) => l.status === 'active').length,
        redeemed_orders: orders.filter((o) => o.status === 'picked_up').length,
      };
    },
  };

  let menu: MenuItem[] = pos === 'none' ? [] : FIXTURE_MENU.map((m) => ({ ...m, allergens: [...m.allergens] }));
  const findItem = (id: string) => {
    const found = menu.find((m) => m.id === id);
    if (!found) throw new MenuError('NOT_FOUND');
    return found;
  };
  let categories: Category[] = FIXTURE_CATEGORIES.map((c) => ({ ...c }));
  const categoryKey = (name: string) => name.trim().toLocaleLowerCase('uk');
  const checkCategoryName = (name: string, exceptId?: string) => {
    if (!name.trim()) throw new MenuError('VALIDATION');
    if (categories.some((c) => c.id !== exceptId && categoryKey(c.name) === categoryKey(name))) throw new MenuError('CATEGORY_NAME_TAKEN');
  };
  const menuWait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new MenuError('NETWORK')) : resolve()), delayMs));

  const menuService: MenuService = {
    async categories() {
      await menuWait();
      return categories.map((c) => ({ ...c }));
    },
    async list(categoryId) {
      await menuWait();
      return menu.filter((m) => !categoryId || m.category_id === categoryId).map((m) => ({ ...m }));
    },
    async get(id) {
      await menuWait();
      return { ...findItem(id) };
    },
    async create(input) {
      await menuWait();
      if (!input.name.trim()) throw new MenuError('VALIDATION');
      const stamp = now().toISOString();
      const created: MenuItem = { id: `menu-new-${++seq}`, allergens: [], cost_price_minor: null, discount_percent: null, ...input, version: 1, created_at: stamp, updated_at: stamp, photo: null, source: 'manual' };
      menu = [...menu, created];
      return { ...created };
    },
    async update(id, patch) {
      await menuWait();
      const current = findItem(id);
      if (patch.version !== current.version) throw new MenuError('VERSION_CONFLICT');
      // Назву й ціну позиції з каси змінюють у касі — при наступному імпорті вони однаково перезапишуться.
      if (current.source === 'pos' && (patch.name !== undefined || patch.base_price_minor !== undefined || patch.cost_price_minor !== undefined)) throw new MenuError('READ_ONLY');
      if (patch.name !== undefined && !patch.name.trim()) throw new MenuError('VALIDATION');
      if (patch.discount_percent != null && !isValidDiscount(patch.discount_percent)) throw new MenuError('VALIDATION');
      const next: MenuItem = { ...current, ...patch, version: current.version + 1, updated_at: now().toISOString() };
      menu = menu.map((m) => (m.id === id ? next : m));
      return { ...next };
    },
    // Позицію з каси видаляють у касі — як і назву й ціну.
    async remove(id) {
      await menuWait();
      if (findItem(id).source === 'pos') throw new MenuError('READ_ONLY');
      menu = menu.filter((m) => m.id !== id);
    },
    async createCategory(name) {
      await menuWait();
      checkCategoryName(name);
      const created: Category = { id: `category-new-${++seq}`, name: name.trim() };
      categories = [...categories, created];
      return { ...created };
    },
    async renameCategory(id, name) {
      await menuWait();
      if (!categories.some((c) => c.id === id)) throw new MenuError('NOT_FOUND');
      checkCategoryName(name, id);
      categories = categories.map((c) => (c.id === id ? { ...c, name: name.trim() } : c));
      return { id, name: name.trim() };
    },
    // Як на сервері: категорію з позиціями не видаляємо (CATEGORY_NOT_EMPTY).
    async deleteCategory(id) {
      await menuWait();
      if (!categories.some((c) => c.id === id)) throw new MenuError('NOT_FOUND');
      if (menu.some((m) => m.category_id === id)) throw new MenuError('CATEGORY_NOT_EMPTY');
      categories = categories.filter((c) => c.id !== id);
    },
  };

  // Каса: Poster «pekarnia-zhyto» з журналом трьох щоденних імпортів (як на макеті «11 Каса підключена»).
  const posStamp = (daysAgo: number) => {
    const d = new Date(now());
    d.setDate(d.getDate() - daysAgo);
    d.setHours(21, 0, 0, 0);
    return d.toISOString();
  };
  const posRun = (id: string, daysAgo: number, created: number, updated: number, skipped: number, floor: number): PosImportRun => ({
    id, kind: 'stock', trigger: 'schedule', status: 'succeeded', created, updated, skipped, floor_applied: floor,
    error_code: null, warning_code: null, created_at: posStamp(daysAgo), started_at: posStamp(daysAgo), finished_at: posStamp(daysAgo),
  });
  const connectPos = (account: string): PosConnection => ({
    provider: 'poster', account, status: 'connected', import_time: '21:00', pickup_from: '21:30', pickup_to: '22:30', publish_immediately: true,
    last_error_code: null, last_error_at: null, last_success_at: posStamp(0), last_failed_run_id: null, last_warning_run_id: null,
    version: 1, created_at: posStamp(3), updated_at: posStamp(0),
  });
  let posConn: PosConnection | null = pos === 'none' ? null : connectPos('pekarnia-zhyto');
  let posRuns: PosImportRun[] = pos === 'none' ? [] : [posRun('pos-run-3', 0, 8, 2, 1, 2), posRun('pos-run-2', 1, 7, 0, 0, 0), posRun('pos-run-1', 3, 9, 1, 0, 0)];
  const posWait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new PosError('NETWORK')) : resolve()), delayMs));
  const requirePos = () => {
    if (!posConn) throw new PosError('VALIDATION');
    return posConn;
  };

  const posService: PosService = {
    async get() {
      await posWait();
      return posConn && { ...posConn };
    },
    async connect({ account, token }) {
      await posWait();
      // Заглушка «Poster не прийняв ключ» — щоб показати екран «10 Каса · ключ не підходить».
      if (token.trim() === 'wrong') throw new PosError('TOKEN_REJECTED');
      posConn = { ...connectPos(account.trim()), version: (posConn?.version ?? 0) + 1 };
      return { ...posConn };
    },
    async updateSettings(patch) {
      await posWait();
      const current = requirePos();
      posConn = { ...current, ...patch, version: current.version + 1, updated_at: now().toISOString() };
      return { ...posConn };
    },
    async disconnect() {
      await posWait();
      requirePos();
      posConn = null;
    },
    async listImports() {
      await posWait();
      return posRuns.map((r) => ({ ...r }));
    },
    async importNow() {
      await posWait();
      requirePos();
      const stamp = now().toISOString();
      const run: PosImportRun = { ...posRun(`pos-run-new-${++seq}`, 0, 0, 0, 0, 0), trigger: 'manual', created_at: stamp, started_at: stamp, finished_at: stamp };
      posRuns = [run, ...posRuns].slice(0, 20);
      return { id: run.id };
    },
  };

  // «Ціни лотів»: типові 50 % і 0 %, межі — як на сервері.
  let pricing: PricingSettings = { ...PRICING_DEFAULTS };
  const pricingWait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new PricingError('NETWORK')) : resolve()), delayMs));
  const pricingService: PricingService = {
    async get() {
      await pricingWait();
      return { ...pricing };
    },
    async update(patch) {
      await pricingWait();
      const next = { ...pricing, ...patch };
      const errors = validatePricing(next);
      if (errors.lot_discount_percent || errors.min_markup_percent) throw new PricingError('VALIDATION');
      pricing = next;
      return { ...pricing };
    },
  };

  const pointFor = (date: string): TrendPoint => {
    const daysAgo = Math.round((new Date(isoDate(now())).getTime() - new Date(date).getTime()) / 86_400_000);
    if (sales === 'none' || daysAgo < 0) return { date, revenue_minor: 0, items_count: 0 };
    const [y, m, d] = date.split('-').map(Number);
    const revenue = Math.round(WEEKDAY_REVENUE[new Date(y, m - 1, d).getDay()] * (daysAgo >= 7 ? 0.85 : 1));
    return { date, revenue_minor: revenue * 100, items_count: Math.round(revenue / 67) };
  };
  const pointsBetween = (from: string, to: string) => {
    const points: TrendPoint[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) points.push(pointFor(date));
    return points;
  };
  const atOn = (date: string, hhmm: string) => {
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = hhmm.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm).toISOString();
  };
  /** Продажі журналу за днями `from`…`to`, новіші першими; дні в майбутньому й без продажів пропущено. */
  const journalBetween = (from: string, to: string): SaleRecord[] => {
    if (sales === 'none') return [];
    const today = isoDate(now());
    const rows: SaleRecord[] = [];
    for (let date = to; date >= from; date = addDays(date, -1)) {
      if (date > today) continue;
      (date === today ? TODAY_SALES : EARLIER_SALES).forEach(([name, photo, quantity, price, time, state], n) => {
        const purchased = atOn(date, time);
        rows.push({
          order_id: `order-${date}-${n}`,
          lot_name: name,
          photo_url: P[photo],
          quantity,
          unit_price_minor: price,
          total_minor: quantity * price,
          purchased_at: purchased,
          purchased_date: date,
          pickup_to: atOn(date, '21:00'),
          state,
          redeemed_at: state === 'redeemed' ? new Date(new Date(purchased).getTime() + 22 * 60_000).toISOString() : null,
          fiscal_receipt: null,
        });
      });
    }
    return rows;
  };
  const analyticsWait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new Error('NETWORK')) : resolve()), delayMs));

  const analyticsService: AnalyticsService = {
    async summary(period) {
      await analyticsWait();
      const today = isoDate(now());
      const from = addDays(today, -(period === 'day' ? 1 : PERIOD_DAYS[period]) + 1);
      const points = pointsBetween(from, today);
      const [y, m, d] = from.split('-').map(Number);
      return {
        period,
        from: new Date(y, m - 1, d).toISOString(),
        to: now().toISOString(),
        recovered_revenue_minor: points.reduce((s, p) => s + p.revenue_minor, 0),
        saved_items_count: points.reduce((s, p) => s + p.items_count, 0),
        currency: 'UAH',
        generated_at: now().toISOString(),
        cached: false,
      };
    },
    async salesTrend(from, to) {
      await analyticsWait();
      if (to < from || pointsBetween(from, to).length > TREND_MAX_DAYS) throw new Error('VALIDATION_ERROR');
      return { from, to, currency: 'UAH', points: pointsBetween(from, to) };
    },
    async sales({ from, to, state, cursor, limit = 50 }) {
      await analyticsWait();
      if (to < from || pointsBetween(from, to).length > JOURNAL_MAX_DAYS) throw new Error('VALIDATION_ERROR');
      const all = journalBetween(from, to);
      const filtered = state ? all.filter((r) => r.state === state) : all;
      const start = cursor ? Number(cursor) : 0;
      const items = filtered.slice(start, start + limit);
      const days = [...new Set(all.map((r) => r.purchased_date))].map((date) => {
        const rows = all.filter((r) => r.purchased_date === date);
        return { date, orders_count: rows.length, items_count: rows.reduce((n, r) => n + r.quantity, 0), revenue_minor: rows.reduce((n, r) => n + r.total_minor, 0) };
      });
      return {
        from,
        to,
        currency: 'UAH',
        totals: {
          orders_count: all.length,
          items_count: all.reduce((n, r) => n + r.quantity, 0),
          revenue_minor: all.reduce((n, r) => n + r.total_minor, 0),
          redeemed_items_count: all.filter((r) => r.state === 'redeemed').reduce((n, r) => n + r.quantity, 0),
          not_picked_up_count: all.filter((r) => r.state === 'not_picked_up').length,
        },
        days,
        items,
        next_cursor: start + limit < filtered.length ? String(start + limit) : null,
      };
    },
    async shiftReport(date) {
      await analyticsWait();
      const today = isoDate(now());
      const day = date ?? today;
      const seed = sales === 'none' ? [] : day === today ? SHIFT_SEED : SHIFT_SEED.map((i) => ({ ...i, pickup_ended: true, on_sale: 0, unsold: i.unsold + i.on_sale, unsold_minor: i.unsold_minor + i.on_sale * 4000 }));
      const items: ShiftReportItem[] = seed.map((i, n) => ({ ...i, lot_id: `lot-shift-${day}-${n}`, pickup_from: atOn(day, '17:00'), pickup_to: atOn(day, n === 0 ? '19:00' : '23:00') }));
      const keys = ['offered', 'sold', 'redeemed', 'not_picked_up', 'unsold', 'on_sale', 'sold_minor', 'unsold_minor'] as const;
      const totals = Object.fromEntries(keys.map((k) => [k, items.reduce((n, i) => n + i[k], 0)])) as Record<(typeof keys)[number], number>;
      return { date: day, currency: 'UAH', generated_at: now().toISOString(), totals, items };
    },
    async exportCsv(from, to) {
      await analyticsWait();
      const money = (minor: number) => (minor / 100).toFixed(2).replace('.', ',');
      // Як на сервері: 9-та колонка «Сюрприз» є завжди (у тестовому журналі сюрпризів немає).
      const lines = [['Дата', 'Час', 'Тип', 'Позиція', 'Кількість', 'Ціна, ₴', 'Сума, ₴', 'Видано', 'Сюрприз']];
      for (const r of [...journalBetween(from, to)].reverse()) {
        const time = new Date(r.purchased_at);
        lines.push([r.purchased_date, `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`, 'Продаж', r.lot_name, String(r.quantity), money(r.unit_price_minor), money(r.total_minor), r.state === 'redeemed' ? 'так' : 'ні', 'ні']);
        if (r.state === 'not_picked_up') lines.push([r.purchased_date, '21:00', 'Не продано', r.lot_name, '2', money(r.unit_price_minor), money(2 * r.unit_price_minor), '', 'ні']);
      }
      return `\uFEFF${lines.map((l) => l.map((c) => (/[;"\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(';')).join('\r\n')}\r\n`;
    },
  };

  let staffList: Staff[] = FIXTURE_STAFF.filter((s) => staff === 'ok' || s.role === 'admin').map((s) => ({ ...s }));
  const staffWait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new StaffError('NETWORK')) : resolve()), delayMs));
  const findStaff = (id: string) => {
    const found = staffList.find((s) => s.id === id);
    if (!found) throw new StaffError('NOT_FOUND');
    return found;
  };
  // Як на сервері: вмикати, вимикати й знеособлювати можна лише касира; адміністраторів веде оператор платформи.
  const requireCashier = (found: Staff) => {
    if (found.role !== 'cashier') throw new StaffError('FORBIDDEN');
    return found;
  };
  const putStaff = (next: Staff) => {
    staffList = staffList.map((s) => (s.id === next.id ? next : s));
    return { ...next };
  };

  const staffService: StaffService = {
    async list(filter) {
      await staffWait();
      return staffList.filter((s) => filter?.is_active === undefined || s.is_active === filter.is_active).map((s) => ({ ...s }));
    },
    async create(input) {
      await staffWait();
      if (Object.values(validateCashier(input)).some(Boolean)) throw new StaffError('VALIDATION');
      const login = input.login.trim();
      // Логін унікальний без огляду на регістр.
      if (staffList.some((s) => s.login.toLowerCase() === login.toLowerCase())) throw new StaffError('LOGIN_TAKEN');
      const created: Staff = { id: `staff-new-${++seq}`, login, display_name: input.display_name.trim(), role: 'cashier', is_active: true, created_at: now().toISOString() };
      staffList = [...staffList, created];
      return { ...created };
    },
    async update(id, patch) {
      await staffWait();
      const current = findStaff(id);
      if (patch.is_active !== undefined) requireCashier(current);
      if (patch.display_name !== undefined && !patch.display_name.trim()) throw new StaffError('VALIDATION');
      return putStaff({ ...current, ...patch, ...(patch.display_name !== undefined ? { display_name: patch.display_name.trim() } : {}) });
    },
    async anonymize(id) {
      await staffWait();
      const current = requireCashier(findStaff(id));
      putStaff({ ...current, display_name: ANONYMIZED_NAME, login: `${ANONYMIZED_LOGIN_PREFIX}${(++seq).toString(16).padStart(8, '0')}`, is_active: false });
    },
  };

  return { staff: staffService, lots: lotsService, recognition: recognitionService, pickup: pickupService, orders: ordersService, profile: profileService, menu: menuService, pos: posService, pricing: pricingService, analytics: analyticsService };
}

/** Один екземпляр на весь застосунок (поки немає API). */
export const backend = createMockBackend();
