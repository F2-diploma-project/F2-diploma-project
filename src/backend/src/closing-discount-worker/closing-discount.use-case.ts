import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { activeStep, closingPrice, localMinutes, type ClosingStep } from '../lots/domain/closing-discount';
import { costFloor } from '../lots/domain/lot-price';

interface CandidateRow {
  id: string;
  version: number;
  base_price_minor: number;
  reference_price_minor: number;
  timezone: string;
  min_markup_percent: number;
  cost_price_minor: number | null;
  steps: ClosingStep[];
}

/** Active lots with the switch on, of venues with the schedule on (FR-CD-05); not a surprise, pickup not over. */
const CANDIDATES = `SELECT l.id, l.version, l.base_price_minor, l.reference_price_minor, v.timezone, v.min_markup_percent,
    (SELECT m.cost_price_minor FROM menu_items m WHERE m.venue_id = l.venue_id AND m.id = l.menu_item_id) AS cost_price_minor,
    (SELECT json_agg(json_build_object('startsAt', to_char(s.starts_at, 'HH24:MI'), 'percent', s.percent) ORDER BY s.starts_at)
     FROM closing_discount_steps s WHERE s.venue_id = v.id) AS steps
  FROM lots l JOIN venues v ON v.id = l.venue_id
  WHERE l.status = 'active' AND l.closing_discount AND NOT l.is_surprise AND l.reference_price_minor IS NOT NULL
    AND l.pickup_to > $1 AND v.closing_discount_enabled AND v.suspended_at IS NULL
    AND EXISTS (SELECT 1 FROM closing_discount_steps s WHERE s.venue_id = v.id)`;

/** Only a lot unchanged since it was read: a parallel edit by the staff wins, the next pass retries. */
const LOWER = `UPDATE lots SET base_price_minor = $3, closing_discount_percent = $4, version = version + 1
  WHERE id = $1 AND version = $2 AND status = 'active'`;

/**
 * One pass of «Знижка до закриття» (PRD 6, FR-CD-07): lowers the price of each lot whose venue step has started.
 * Never raises a price, so repeating a pass changes nothing. The trigger bumps updated_at, so the lot reaches the feed.
 */
@Injectable()
export class ClosingDiscountUseCase {
  private readonly logger = new Logger('ClosingDiscount');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async run(now = new Date()): Promise<{ lowered: number }> {
    const candidates = (await this.pool.query<CandidateRow>(CANDIDATES, [now])).rows;
    let lowered = 0;
    for (const lot of candidates) {
      const step = activeStep(lot.steps, localMinutes(now, lot.timezone));
      if (!step) continue;
      const price = closingPrice({
        referenceMinor: lot.reference_price_minor,
        percent: step.percent,
        floorMinor: lot.cost_price_minor === null ? null : costFloor(lot.cost_price_minor, lot.min_markup_percent),
        currentMinor: lot.base_price_minor,
      });
      if (price >= lot.base_price_minor) continue;
      const result = await this.pool.query(LOWER, [lot.id, lot.version, price, step.percent]);
      lowered += result.rowCount ?? 0;
    }
    if (lowered > 0) this.logger.log(JSON.stringify({ event: 'closing_discount.applied', lots: lowered }));
    return { lowered };
  }
}
