import { Pool, PoolClient } from 'pg';
import type { ClosingStep } from '../lots/domain/closing-discount';

export interface ClosingDiscountSettings {
  enabled: boolean;
  /** Ordered by time. */
  steps: ClosingStep[];
}

interface SettingsRow {
  enabled: boolean;
  steps: { starts_at: string; percent: number }[];
}

const SELECT_SETTINGS = `SELECT v.closing_discount_enabled AS enabled,
  COALESCE((SELECT json_agg(json_build_object('starts_at', to_char(s.starts_at, 'HH24:MI'), 'percent', s.percent) ORDER BY s.starts_at)
            FROM closing_discount_steps s WHERE s.venue_id = v.id), '[]'::json) AS steps
  FROM venues v WHERE v.id = $1`;

function toSettings(row: SettingsRow): ClosingDiscountSettings {
  return { enabled: row.enabled, steps: row.steps.map((step) => ({ startsAt: step.starts_at, percent: step.percent })) };
}

/** SQL of «Знижка до закриття» (PRD 6). Fixed SQL text, no interpolation. */
export const closingDiscountRepository = {
  async find(db: Pool | PoolClient, venueId: string): Promise<ClosingDiscountSettings | null> {
    const row = (await db.query<SettingsRow>(SELECT_SETTINGS, [venueId])).rows[0];
    return row ? toSettings(row) : null;
  },

  /** Replaces the whole schedule; call inside a transaction. False when the venue does not exist. */
  async replace(client: PoolClient, venueId: string, enabled: boolean, steps: readonly ClosingStep[]): Promise<boolean> {
    const updated = await client.query('UPDATE venues SET closing_discount_enabled = $2 WHERE id = $1', [venueId, enabled]);
    if (updated.rowCount !== 1) return false;
    await client.query('DELETE FROM closing_discount_steps WHERE venue_id = $1', [venueId]);
    await client.query(
      `INSERT INTO closing_discount_steps (venue_id, starts_at, percent)
       SELECT $1, s.starts_at::time, s.percent FROM unnest($2::text[], $3::smallint[]) AS s (starts_at, percent)`,
      [venueId, steps.map((step) => step.startsAt), steps.map((step) => step.percent)],
    );
    return true;
  },
};
