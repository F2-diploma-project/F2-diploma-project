import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { UpdatePricingSettingsRequest } from './pricing-settings.dto';
import { PricingSettings, pricingSettingsRepository } from './pricing-settings.repository';

/** «Ціни лотів» (PRD 4.12): the venue discount and minimum markup, independent of any POS connection. */
@Injectable()
export class PricingSettingsService {
  private readonly logger = new Logger('PricingSettings');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(venueId: string): Promise<PricingSettings> {
    const settings = await pricingSettingsRepository.find(this.pool, venueId);
    if (!settings) throw ApiError.unauthorized();
    return settings;
  }

  async update(userId: string, venueId: string, body: UpdatePricingSettingsRequest): Promise<PricingSettings> {
    if (body.lot_discount_percent === undefined && body.min_markup_percent === undefined) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain at least one field to change' }]);
    }
    const settings = await pricingSettingsRepository.update(
      this.pool,
      venueId,
      body.lot_discount_percent ?? null,
      body.min_markup_percent ?? null,
    );
    if (!settings) throw ApiError.unauthorized();
    this.logger.log(
      JSON.stringify({
        event: 'pricing_settings.updated',
        user_id: userId,
        lot_discount_percent: settings.lotDiscountPercent,
        min_markup_percent: settings.minMarkupPercent,
      }),
    );
    return settings;
  }
}
