import { PoolClient } from 'pg';
import type { PosMenuUpsertResult } from '../catalog/catalog.service';
import type { PosMenuProduct } from './pos-provider.port';

export type { PosMenuUpsertResult };

/**
 * Narrow view of the catalog for the POS import: writes the POS menu inside the caller's transaction.
 * CatalogService satisfies it structurally, so `catalog` never imports `pos`.
 */
export interface PosMenuWriter {
  upsertFromPos(client: PoolClient, venueId: string, items: PosMenuProduct[]): Promise<PosMenuUpsertResult>;
}

/** What the connection management needs from the catalog, inside its own transaction. CatalogService satisfies it. */
export interface PosCatalogLink {
  /** On disconnect: POS items become manual ones and keep their POS id. */
  releasePosItems(client: PoolClient, venueId: string): Promise<void>;
  /** On a change of the POS account: the old account's ids are forgotten. */
  forgetPosIds(client: PoolClient, venueId: string): Promise<void>;
}
