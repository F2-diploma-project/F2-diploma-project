import { PoolClient } from 'pg';
import type { PosMenuUpsertResult, PosStockKey } from '../catalog/catalog.service';
import type { PosMenuProduct } from './pos-provider.port';

export type { PosMenuUpsertResult, PosStockKey };

/**
 * Narrow view of the catalog for the POS import: writes the POS menu inside the caller's transaction.
 * CatalogService satisfies it structurally, so `catalog` never imports `pos`.
 */
export interface PosMenuWriter {
  /** Writes the POS menu; POS items the menu no longer lists become manual ones. */
  upsertFromPos(client: PoolClient, venueId: string, items: PosMenuProduct[]): Promise<PosMenuUpsertResult>;
  /** The venue's POS items and the keys their stock leftovers use. */
  listPosStockKeys(client: PoolClient, venueId: string): Promise<PosStockKey[]>;
}

/** What the connection management needs from the catalog, inside its own transaction. CatalogService satisfies it. */
export interface PosCatalogLink {
  /** On disconnect: POS items become manual ones and keep their POS id. */
  releasePosItems(client: PoolClient, venueId: string): Promise<void>;
  /** On a change of the POS account: the old account's ids are forgotten. */
  forgetPosIds(client: PoolClient, venueId: string): Promise<void>;
}
