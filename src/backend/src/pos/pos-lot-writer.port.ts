import { PoolClient } from 'pg';
import type { PosLotInput, PosLotOutcome } from '../lots/lots.service';

export type { PosLotInput, PosLotOutcome };

/**
 * Narrow view of the lots module for the POS stock import: creates or refreshes the lot of a menu item for the
 * venue's day inside the caller's transaction. LotsService satisfies it structurally, so `lots` never imports `pos`.
 */
export interface PosLotWriter {
  upsertFromPos(client: PoolClient, venueId: string, lot: PosLotInput): Promise<PosLotOutcome>;
}
