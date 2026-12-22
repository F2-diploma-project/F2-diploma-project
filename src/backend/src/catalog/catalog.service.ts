import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { CreateMenuItemRequest, UpdateMenuItemRequest } from './catalog.dto';
import { CategoryRecord, catalogRepository, MenuItemFields, MenuItemRecord, PosMenuItemInput, PosStockKey } from './catalog.repository';

export type { PosMenuItemInput };

export type { PosStockKey };

export interface PosMenuUpsertResult {
  created: number;
  updated: number;
}

/** Venue menu: categories and menu items. Reading is open to staff, changes to the admin (checked by the controllers). */
@Injectable()
export class CatalogService {
  private readonly logger = new Logger('Catalog');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  listCategories(venueId: string): Promise<CategoryRecord[]> {
    return catalogRepository.listCategories(this.pool, venueId);
  }

  async createCategory(venueId: string, name: string): Promise<CategoryRecord> {
    return this.nameMustBeFree(() => catalogRepository.insertCategory(this.pool, venueId, name));
  }

  async renameCategory(userId: string, venueId: string, categoryId: string, name: string): Promise<CategoryRecord> {
    const category = await this.nameMustBeFree(() => catalogRepository.renameCategory(this.pool, venueId, categoryId, name));
    if (!category) throw this.notFound(userId, 'category', categoryId);
    return category;
  }

  /** Only an empty category can be deleted (409 CATEGORY_NOT_EMPTY otherwise). */
  async deleteCategory(userId: string, venueId: string, categoryId: string): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      if (!(await catalogRepository.lockCategory(client, venueId, categoryId))) {
        throw this.notFound(userId, 'category', categoryId);
      }
      const count = await catalogRepository.countItemsInCategory(client, venueId, categoryId);
      if (count > 0) throw ApiError.categoryNotEmpty(count);
      await catalogRepository.deleteCategory(client, venueId, categoryId);
    });
  }

  listItems(venueId: string, categoryId: string | undefined): Promise<MenuItemRecord[]> {
    return catalogRepository.listItems(this.pool, venueId, categoryId ?? null);
  }

  async getItem(userId: string, venueId: string, itemId: string): Promise<MenuItemRecord> {
    const item = await catalogRepository.findItem(this.pool, venueId, itemId);
    if (!item) throw this.notFound(userId, 'menu_item', itemId);
    return item;
  }

  async createItem(userId: string, venueId: string, body: CreateMenuItemRequest): Promise<MenuItemRecord> {
    return withTransaction(this.pool, async (client) => {
      // Locking the category keeps a concurrent delete of it from failing on the foreign key.
      if (!(await catalogRepository.lockCategory(client, venueId, body.category_id))) {
        throw this.notFound(userId, 'category', body.category_id);
      }
      return catalogRepository.insertItem(client, venueId, {
        categoryId: body.category_id,
        name: body.name,
        basePriceMinor: body.base_price_minor,
        allergens: body.allergens ?? [],
        costPriceMinor: body.cost_price_minor ?? null,
        discountPercent: body.discount_percent ?? null,
      });
    });
  }

  /** Optimistic locking: the change applies only on the version the client read. */
  async updateItem(userId: string, venueId: string, itemId: string, body: UpdateMenuItemRequest): Promise<MenuItemRecord> {
    const { version, ...changes } = body;
    const values: unknown[] = Object.values(changes);
    if (values.every((value) => value === undefined)) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain at least one field to change' }]);
    }

    return withTransaction(this.pool, async (client) => {
      const item = await catalogRepository.findItem(client, venueId, itemId, true);
      if (!item) throw this.notFound(userId, 'menu_item', itemId);
      if (item.version !== version) throw ApiError.versionConflict(version, item.version, 'Menu item');
      if (item.source === 'pos') this.posFieldsMustStay(item, changes);
      const fields: MenuItemFields = {
        categoryId: changes.category_id ?? item.categoryId,
        name: changes.name ?? item.name,
        basePriceMinor: changes.base_price_minor ?? item.basePriceMinor,
        allergens: changes.allergens ?? item.allergens,
        // null is a value here (clears the field), so only a missing key keeps the stored one.
        costPriceMinor: changes.cost_price_minor === undefined ? item.costPriceMinor : changes.cost_price_minor,
        discountPercent: changes.discount_percent === undefined ? item.discountPercent : changes.discount_percent,
      };
      if (fields.categoryId !== item.categoryId && !(await catalogRepository.lockCategory(client, venueId, fields.categoryId))) {
        throw this.notFound(userId, 'category', fields.categoryId);
      }
      return catalogRepository.updateItem(client, venueId, itemId, fields);
    });
  }

  async deleteItem(userId: string, venueId: string, itemId: string): Promise<void> {
    if (!(await catalogRepository.deleteItem(this.pool, venueId, itemId))) throw this.notFound(userId, 'menu_item', itemId);
    this.logger.log(JSON.stringify({ event: 'menu_item.deleted', menu_item_id: itemId, user_id: userId }));
  }

  /**
   * Writes the POS menu inside the caller's transaction: items are matched by their POS id, a missing category is
   * created by name, manual items are never touched. Satisfies the `PosMenuWriter` port of the pos modules.
   */
  async upsertFromPos(client: PoolClient, venueId: string, items: PosMenuItemInput[]): Promise<PosMenuUpsertResult> {
    const categories = new Map<string, string>();
    const result: PosMenuUpsertResult = { created: 0, updated: 0 };
    for (const item of items) {
      let categoryId = categories.get(item.categoryName);
      if (categoryId === undefined) {
        categoryId = await catalogRepository.ensureCategory(client, venueId, item.categoryName);
        categories.set(item.categoryName, categoryId);
      }
      const outcome = await catalogRepository.upsertPosItem(client, venueId, categoryId, item);
      if (outcome === 'created') result.created += 1;
      if (outcome === 'updated') result.updated += 1;
    }
    // Items gone from the POS stay in the menu as manual ones (UC-2, TC-2.2).
    await catalogRepository.releaseGonePosItems(
      client,
      venueId,
      items.map((item) => item.externalId),
    );
    return result;
  }

  /** The venue's POS items and their stock keys, inside the caller's transaction. */
  async listPosStockKeys(client: PoolClient, venueId: string): Promise<PosStockKey[]> {
    return catalogRepository.listPosStockKeys(client, venueId);
  }

  /** On a POS disconnect, inside the caller's transaction: POS items become manual ones (UC-3). */
  async releasePosItems(client: PoolClient, venueId: string): Promise<void> {
    await catalogRepository.releasePosItems(client, venueId);
  }

  /** On a change of the POS account, inside the caller's transaction: the old account's ids no longer apply. */
  async forgetPosIds(client: PoolClient, venueId: string): Promise<void> {
    await catalogRepository.forgetPosIds(client, venueId);
  }

  /** The POS owns the name, price and cost of its items (PRD 4.13); the discount stays editable. */
  private posFieldsMustStay(item: MenuItemRecord, changes: Omit<UpdateMenuItemRequest, 'version'>): void {
    const issues: { field: string; issue: string }[] = [];
    if (changes.name !== undefined && changes.name !== item.name) issues.push({ field: 'name', issue: 'is set by the POS' });
    if (changes.base_price_minor !== undefined && changes.base_price_minor !== item.basePriceMinor) {
      issues.push({ field: 'base_price_minor', issue: 'is set by the POS' });
    }
    if (changes.cost_price_minor !== undefined && changes.cost_price_minor !== item.costPriceMinor) {
      issues.push({ field: 'cost_price_minor', issue: 'is set by the POS' });
    }
    if (issues.length > 0) throw ApiError.validation(issues);
  }

  private async nameMustBeFree<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) throw ApiError.categoryNameTaken();
      throw error;
    }
  }

  /** Another venue's id answers like a missing one, and the attempt goes to the security log. */
  private notFound(userId: string, resource: string, id: string): ApiError {
    this.logger.warn(JSON.stringify({ event: 'resource.not_found', resource, id, user_id: userId }));
    return ApiError.notFound();
  }
}
