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
