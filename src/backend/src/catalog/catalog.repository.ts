import { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

export interface CategoryRecord {
  id: string;
  name: string;
}

export type MenuItemSource = 'manual' | 'pos';

export interface MenuItemRecord {
  id: string;
  categoryId: string;
  name: string;
  source: MenuItemSource;
  /** Id of the item in the POS; kept after a disconnect so a reconnect matches the item again. */
  externalId: string | null;
  basePriceMinor: number;
  /** Prime cost in minor units; null when unknown (no «Не в збиток» floor). */
  costPriceMinor: number | null;
  /** The item's own lot discount; null means the venue discount applies. */
  discountPercent: number | null;
  allergens: string[];
  photoUrl: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

/** A POS item of the venue and the keys its stock leftovers use. */
export interface PosStockKey {
  menuItemId: string;
  externalId: string;
  /** Goods: Poster's ingredient_id; null for dishes (tech cards), which have no stock leftovers and get no POS lots. */
  externalStockId: string | null;
}

/** A menu item as the POS describes it (already filtered and in minor units). */
export interface PosMenuItemInput {
  externalId: string;
  /** Key of goods in the POS stock leftovers (Poster ingredient_id); null for dishes, which have no leftovers. */
  externalStockId: string | null;
  name: string;
  categoryName: string;
  basePriceMinor: number;
  /** Prime cost in minor units; null when the POS has none. */
  costPriceMinor: number | null;
}

/** The venue's lot pricing settings (PRD 4.12), shared by Snap & Sell and the POS import. */
export interface VenuePricing {
  venueDiscountPercent: number;
  minMarkupPercent: number;
}

export interface MenuItemFields {
  categoryId: string;
  name: string;
  basePriceMinor: number;
  allergens: string[];
  /** Left out means null (unknown cost, the venue discount). */
  costPriceMinor?: number | null;
  discountPercent?: number | null;
}

interface MenuItemRow {
  id: string;
  category_id: string;
  name: string;
  source: MenuItemSource;
  external_id: string | null;
  base_price_minor: number;
  cost_price_minor: number | null;
  discount_percent: number | null;
  allergens: string[];
  photo_url: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

function toMenuItem(row: MenuItemRow): MenuItemRecord {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    source: row.source,
    externalId: row.external_id,
    basePriceMinor: row.base_price_minor,
    costPriceMinor: row.cost_price_minor,
    discountPercent: row.discount_percent,
    allergens: row.allergens,
    photoUrl: row.photo_url,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ITEM_COLUMNS =
  'id, category_id, name, source, external_id, base_price_minor, cost_price_minor, discount_percent, allergens, photo_url, version, created_at, updated_at';

// Fixed SQL text: queries never receive interpolated strings (design doc, section 2.8).
const SELECT_ITEM = `SELECT ${ITEM_COLUMNS} FROM menu_items WHERE venue_id = $1 AND id = $2`;
const SELECT_ITEM_FOR_UPDATE = `${SELECT_ITEM} FOR UPDATE`;
// A POS item is matched by its POS id; a row changes (and its version grows) only when a POS field differs.
const UPSERT_POS_ITEM = `INSERT INTO menu_items
         (venue_id, category_id, name, base_price_minor, source, external_id, external_stock_id, cost_price_minor)
       VALUES ($1, $2, $3, $4, 'pos', $5, $6, $7)
       ON CONFLICT (venue_id, external_id) WHERE external_id IS NOT NULL DO UPDATE
         SET category_id = EXCLUDED.category_id, name = EXCLUDED.name, base_price_minor = EXCLUDED.base_price_minor,
             source = 'pos', external_stock_id = EXCLUDED.external_stock_id, cost_price_minor = EXCLUDED.cost_price_minor,
             version = menu_items.version + 1, updated_at = clock_timestamp()
         WHERE (menu_items.category_id, menu_items.name, menu_items.base_price_minor, menu_items.source,
                menu_items.external_stock_id, menu_items.cost_price_minor)
               IS DISTINCT FROM
               (EXCLUDED.category_id, EXCLUDED.name, EXCLUDED.base_price_minor, EXCLUDED.source,
                EXCLUDED.external_stock_id, EXCLUDED.cost_price_minor)
       RETURNING (xmax = 0) AS inserted`;
// uuidv7 ids grow with creation time, so ordering by id lists rows in the order they were added.
const LIST_ITEMS = `SELECT ${ITEM_COLUMNS} FROM menu_items
       WHERE venue_id = $1 AND ($2::uuid IS NULL OR category_id = $2::uuid)
       ORDER BY id`;

/** SQL of the `catalog` module (the only writer of categories and menu_items). */
export const catalogRepository = {
  async venuePricing(db: Db, venueId: string): Promise<VenuePricing> {
    const result = await db.query<{ lot_discount_percent: number; min_markup_percent: number }>(
      'SELECT lot_discount_percent, min_markup_percent FROM venues WHERE id = $1',
      [venueId],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Venue does not exist');
    return { venueDiscountPercent: row.lot_discount_percent, minMarkupPercent: row.min_markup_percent };
  },

  async listCategories(db: Db, venueId: string): Promise<CategoryRecord[]> {
    const result = await db.query<CategoryRecord>('SELECT id, name FROM categories WHERE venue_id = $1 ORDER BY id', [venueId]);
    return result.rows;
  },

  async categoryExists(db: Db, venueId: string, categoryId: string): Promise<boolean> {
    const result = await db.query<{ exists: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM categories WHERE venue_id = $1 AND id = $2) AS exists',
      [venueId, categoryId],
    );
    return result.rows[0]?.exists ?? false;
  },

  async insertCategory(db: Db, venueId: string, name: string): Promise<CategoryRecord> {
    const result = await db.query<CategoryRecord>(
      'INSERT INTO categories (venue_id, name) VALUES ($1, $2) RETURNING id, name',
      [venueId, name],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Category was not inserted');
    return row;
  },

  /** Null when the venue has no such category. */
  async renameCategory(db: Db, venueId: string, categoryId: string, name: string): Promise<CategoryRecord | null> {
    const result = await db.query<CategoryRecord>(
      'UPDATE categories SET name = $3, updated_at = now() WHERE venue_id = $1 AND id = $2 RETURNING id, name',
      [venueId, categoryId, name],
    );
    return result.rows[0] ?? null;
  },

  /** Locks the category row, so no menu item can be added to it until the end of the transaction. */
  async lockCategory(client: PoolClient, venueId: string, categoryId: string): Promise<boolean> {
    const result = await client.query('SELECT 1 FROM categories WHERE venue_id = $1 AND id = $2 FOR UPDATE', [
      venueId,
      categoryId,
    ]);
    return (result.rowCount ?? 0) > 0;
  },

  async countItemsInCategory(db: Db, venueId: string, categoryId: string): Promise<number> {
    const result = await db.query<{ count: string }>(
      'SELECT count(*) AS count FROM menu_items WHERE venue_id = $1 AND category_id = $2',
      [venueId, categoryId],
    );
    return Number(result.rows[0]?.count ?? 0);
  },

  async deleteCategory(db: Db, venueId: string, categoryId: string): Promise<void> {
    await db.query('DELETE FROM categories WHERE venue_id = $1 AND id = $2', [venueId, categoryId]);
  },

  async listItems(db: Db, venueId: string, categoryId: string | null): Promise<MenuItemRecord[]> {
    const result = await db.query<MenuItemRow>(LIST_ITEMS, [venueId, categoryId]);
    return result.rows.map(toMenuItem);
  },

  /** An item of the venue; `forUpdate` locks the row until the end of the transaction. */
  async findItem(db: Db, venueId: string, itemId: string, forUpdate = false): Promise<MenuItemRecord | null> {
    const result = await db.query<MenuItemRow>(forUpdate ? SELECT_ITEM_FOR_UPDATE : SELECT_ITEM, [venueId, itemId]);
    const row = result.rows[0];
    return row ? toMenuItem(row) : null;
  },

  async insertItem(db: Db, venueId: string, fields: MenuItemFields): Promise<MenuItemRecord> {
    const result = await db.query<MenuItemRow>(
      `INSERT INTO menu_items (venue_id, category_id, name, base_price_minor, allergens, cost_price_minor, discount_percent)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${ITEM_COLUMNS}`,
      [
        venueId,
        fields.categoryId,
        fields.name,
        fields.basePriceMinor,
        fields.allergens,
        fields.costPriceMinor ?? null,
        fields.discountPercent ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Menu item was not inserted');
    return toMenuItem(row);
  },

  /** Writes every editable field and increments the version. */
  async updateItem(client: PoolClient, venueId: string, itemId: string, fields: MenuItemFields): Promise<MenuItemRecord> {
    const result = await client.query<MenuItemRow>(
      `UPDATE menu_items SET category_id = $3, name = $4, base_price_minor = $5, allergens = $6,
                             cost_price_minor = $7, discount_percent = $8,
                             version = version + 1, updated_at = clock_timestamp()
       WHERE venue_id = $1 AND id = $2 RETURNING ${ITEM_COLUMNS}`,
      [
        venueId,
        itemId,
        fields.categoryId,
        fields.name,
        fields.basePriceMinor,
        fields.allergens,
        fields.costPriceMinor ?? null,
        fields.discountPercent ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Menu item disappeared inside its own transaction');
    return toMenuItem(row);
  },

  /** The id of the venue's category with this name, creating it when missing. */
  async ensureCategory(db: Db, venueId: string, name: string): Promise<string> {
    await db.query('INSERT INTO categories (venue_id, name) VALUES ($1, $2) ON CONFLICT (venue_id, name) DO NOTHING', [
      venueId,
      name,
    ]);
    const result = await db.query<{ id: string }>('SELECT id FROM categories WHERE venue_id = $1 AND name = $2', [venueId, name]);
    const row = result.rows[0];
    if (!row) throw new Error('Category was not found after its insert');
    return row.id;
  },

  /** Inserts or updates one POS item; `created`, `updated` or `unchanged`. */
  async upsertPosItem(db: Db, venueId: string, categoryId: string, item: PosMenuItemInput): Promise<'created' | 'updated' | 'unchanged'> {
    const result = await db.query<{ inserted: boolean }>(UPSERT_POS_ITEM, [
      venueId,
      categoryId,
      item.name,
      item.basePriceMinor,
      item.externalId,
      item.externalStockId,
      item.costPriceMinor,
    ]);
    const row = result.rows[0];
    if (!row) return 'unchanged';
    return row.inserted ? 'created' : 'updated';
  },

  /** POS items the POS no longer lists become manual ones (they keep their POS id). */
  async releaseGonePosItems(db: Db, venueId: string, keptExternalIds: string[]): Promise<number> {
    const result = await db.query(
      `UPDATE menu_items SET source = 'manual', version = version + 1, updated_at = clock_timestamp()
       WHERE venue_id = $1 AND source = 'pos' AND NOT (external_id = ANY($2::text[]))`,
      [venueId, keptExternalIds],
    );
    return result.rowCount ?? 0;
  },

  /** The venue's POS items with their stock keys, for matching stock leftovers. */
  async listPosStockKeys(db: Db, venueId: string): Promise<PosStockKey[]> {
    const result = await db.query<{ id: string; external_id: string; external_stock_id: string | null }>(
      `SELECT id, external_id, external_stock_id FROM menu_items WHERE venue_id = $1 AND source = 'pos' ORDER BY id`,
      [venueId],
    );
    return result.rows.map((row) => ({ menuItemId: row.id, externalId: row.external_id, externalStockId: row.external_stock_id }));
  },

  /** POS items become manual ones; they keep their POS id, so reconnecting the same account matches them again. */
  async releasePosItems(db: Db, venueId: string): Promise<number> {
    const result = await db.query(
      `UPDATE menu_items SET source = 'manual', version = version + 1, updated_at = clock_timestamp()
       WHERE venue_id = $1 AND source = 'pos'`,
      [venueId],
    );
    return result.rowCount ?? 0;
  },

  /**
   * Forgets every POS id of the venue (another POS account has other ids): the items become manual ones and the
   * next import creates the new account's items.
   */
  async forgetPosIds(db: Db, venueId: string): Promise<number> {
    const result = await db.query(
      `UPDATE menu_items SET source = 'manual', external_id = NULL, external_stock_id = NULL, version = version + 1,
                             updated_at = clock_timestamp()
       WHERE venue_id = $1 AND (external_id IS NOT NULL OR external_stock_id IS NOT NULL)`,
      [venueId],
    );
    return result.rowCount ?? 0;
  },

  /** False when the venue has no such item. Lots made from it lose the link (ON DELETE SET NULL). */
  async deleteItem(db: Db, venueId: string, itemId: string): Promise<boolean> {
    const result = await db.query('DELETE FROM menu_items WHERE venue_id = $1 AND id = $2', [venueId, itemId]);
    return (result.rowCount ?? 0) > 0;
  },
};
