import { PoolClient } from 'pg';
import type { DraftLotInput } from '../lots/lots.service';

export type { DraftLotInput };

/**
 * Narrow view of the lots module for recognition: creates a draft inside the caller's transaction.
 * LotsService satisfies it structurally, so `lots` never imports `recognition`.
 */
export interface DraftLotWriter {
  /** Returns the id of the new draft lot. Nothing is committed here; the caller owns the transaction. */
  createDraft(client: PoolClient, venueId: string, draft: DraftLotInput, changedBy: string): Promise<string>;
}
