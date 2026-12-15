import { randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import { ApiError } from '../src/common/api-error';
import { withTransaction } from '../src/database/transaction';
import { DraftLotInput, DraftLotWriter } from '../src/recognition/draft-lot-writer.port';
import { LotsService } from '../src/lots/lots.service';
import { createTestApp, TestApp } from './support/test-app';

const HOUR = 60 * 60 * 1000;

describe('LotsService.createDraft (inside a caller transaction)', () => {
  let t: TestApp;
  let writer: DraftLotWriter;
  let venueId: string;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
    writer = t.app.get(LotsService);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    userId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
  });

  async function menuItem(priceMinor: number, forVenue = venueId): Promise<string> {
    const category = await t.pool.query<{ id: string }>(
      "INSERT INTO categories (venue_id, name) VALUES ($1, 'Супи') RETURNING id",
      [forVenue],
    );
    const item = await t.pool.query<{ id: string }>(
      'INSERT INTO menu_items (venue_id, category_id, name, base_price_minor) VALUES ($1, $2, $3, $4) RETURNING id',
      [forVenue, category.rows[0]?.id, 'Борщ', priceMinor],
    );
    return item.rows[0]?.id ?? '';
  }

  function draft(overrides: Partial<DraftLotInput> = {}): DraftLotInput {
    return {
      menuItemId: null,
      name: 'Борщ',
      description: null,
      basePriceMinor: 4500,
      quantity: 3,
      pickupFrom: new Date(Date.now() + HOUR),
      pickupTo: new Date(Date.now() + 3 * HOUR),
      allergens: [],
      bundleItems: [],
      ...overrides,
    };
  }

  const countLots = async (): Promise<number> =>
    Number((await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM lots')).rows[0]?.n);
  const countHistory = async (): Promise<number> =>
    Number((await t.pool.query<{ n: string }>('SELECT count(*) AS n FROM lot_status_history')).rows[0]?.n);

  class Rollback extends Error {}

  it('leaves no lot and no history when the caller rolls back', async () => {
    await expect(
      withTransaction(t.pool, async (client) => {
        await writer.createDraft(client, venueId, draft(), userId);
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);

    expect(await countLots()).toBe(0);
    expect(await countHistory()).toBe(0);
  });

  it('creates a draft lot with a null -> draft status history entry when the caller commits', async () => {
    const itemId = await menuItem(5000);

    const lotId = await withTransaction(t.pool, (client) =>
      writer.createDraft(client, venueId, draft({ menuItemId: itemId, basePriceMinor: 5000 }), userId),
    );

    const lot = await t.pool.query<{ status: string; menu_item_id: string; venue_id: string; base_price_minor: number }>(
      'SELECT status, menu_item_id, venue_id, base_price_minor FROM lots WHERE id = $1',
      [lotId],
    );
    expect(lot.rows).toEqual([{ status: 'draft', menu_item_id: itemId, venue_id: venueId, base_price_minor: 5000 }]);
    const history = await t.pool.query<{ from_status: string | null; to_status: string; changed_by: string }>(
      'SELECT from_status, to_status, changed_by FROM lot_status_history WHERE lot_id = $1',
      [lotId],
    );
    expect(history.rows).toEqual([{ from_status: null, to_status: 'draft', changed_by: userId }]);
  });

  it('writes bundle items of a bundle draft', async () => {
    const lotId = await withTransaction(t.pool, (client) =>
      writer.createDraft(
        client,
        venueId,
        draft({ bundleItems: [{ name: 'Борщ', quantity: 1 }, { name: 'Пампушки', quantity: 2 }] }),
        userId,
      ),
    );

    const items = await t.pool.query<{ name: string; quantity: number }>(
      'SELECT name, quantity FROM lot_bundle_items WHERE lot_id = $1 ORDER BY position',
      [lotId],
    );
    expect(items.rows).toEqual([{ name: 'Борщ', quantity: 1 }, { name: 'Пампушки', quantity: 2 }]);
  });

  it('answers 404 for a missing menu item and writes nothing', async () => {
    const error = await withTransaction(t.pool, (client) =>
      writer.createDraft(client, venueId, draft({ menuItemId: randomUUID() }), userId),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(404);
    expect(await countLots()).toBe(0);
    expect(await countHistory()).toBe(0);
  });

  it("answers 404 for another venue's menu item", async () => {
    const otherVenue = await t.createVenue({ name: 'Інший заклад' });
    const foreignItem = await menuItem(5000, otherVenue);

    const error = await withTransaction(t.pool, (client) =>
      writer.createDraft(client, venueId, draft({ menuItemId: foreignItem, basePriceMinor: 100 }), userId),
    ).catch((e: unknown) => e);

    expect((error as ApiError).getStatus()).toBe(404);
    expect(await countLots()).toBe(0);
  });

  it('answers 400 when the price is above the menu price and writes nothing', async () => {
    const itemId = await menuItem(5000);

    const error = await withTransaction(t.pool, (client) =>
      writer.createDraft(client, venueId, draft({ menuItemId: itemId, basePriceMinor: 5001 }), userId),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(400);
    expect(await countLots()).toBe(0);
    expect(await countHistory()).toBe(0);
  });

  it('accepts a price equal to the menu price', async () => {
    const itemId = await menuItem(5000);

    await withTransaction(t.pool, (client) =>
      writer.createDraft(client, venueId, draft({ menuItemId: itemId, basePriceMinor: 5000 }), userId),
    );

    expect(await countLots()).toBe(1);
  });

  it('locks the menu item until the caller finishes', async () => {
    const itemId = await menuItem(5000);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => undefined;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });

    const caller = withTransaction(t.pool, async (client: PoolClient) => {
      await writer.createDraft(client, venueId, draft({ menuItemId: itemId, basePriceMinor: 5000 }), userId);
      locked();
      await held;
    });
    await lockTaken;

    const other = await t.pool.connect();
    try {
      await other.query('BEGIN');
      const result = await other.query('SELECT id FROM menu_items WHERE id = $1 FOR UPDATE NOWAIT', [itemId]).catch(
        (e: unknown) => e,
      );
      expect((result as { code?: string }).code).toBe('55P03');
      await other.query('ROLLBACK');
    } finally {
      other.release();
      release();
    }
    await caller;
  });
});
