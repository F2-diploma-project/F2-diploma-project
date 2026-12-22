import { Pool } from 'pg';

export interface PricingSettings {
  lotDiscountPercent: number;
  minMarkupPercent: number;
}

interface PricingRow {
  lot_discount_percent: number;
  min_markup_percent: number;
}

function toSettings(row: PricingRow): PricingSettings {
  return { lotDiscountPercent: row.lot_discount_percent, minMarkupPercent: row.min_markup_percent };
}

/** SQL of the venue lot pricing settings (two columns of `venues`). Fixed SQL text, no interpolation. */
export const pricingSettingsRepository = {
  async find(pool: Pool, venueId: string): Promise<PricingSettings | null> {
    const result = await pool.query<PricingRow>('SELECT lot_discount_percent, min_markup_percent FROM venues WHERE id = $1', [
      venueId,
    ]);
    const row = result.rows[0];
    return row ? toSettings(row) : null;
  },

  /** A null value keeps the stored one; null when the venue does not exist. */
  async update(
    pool: Pool,
    venueId: string,
    lotDiscountPercent: number | null,
    minMarkupPercent: number | null,
  ): Promise<PricingSettings | null> {
    const result = await pool.query<PricingRow>(
      `UPDATE venues SET lot_discount_percent = COALESCE($2::smallint, lot_discount_percent),
                         min_markup_percent = COALESCE($3::smallint, min_markup_percent)
       WHERE id = $1 RETURNING lot_discount_percent, min_markup_percent`,
      [venueId, lotDiscountPercent, minMarkupPercent],
    );
    const row = result.rows[0];
    return row ? toSettings(row) : null;
  },
};
