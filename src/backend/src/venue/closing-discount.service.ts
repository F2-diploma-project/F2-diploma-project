import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { stepIssues, type ClosingStep } from '../lots/domain/closing-discount';
import { PutClosingDiscountRequest } from './closing-discount.dto';
import { closingDiscountRepository, ClosingDiscountSettings } from './closing-discount.repository';

/** «Знижка до закриття» (PRD 6): the venue's evening discount schedule, admin only. */
@Injectable()
export class ClosingDiscountService {
  private readonly logger = new Logger('ClosingDiscount');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(venueId: string): Promise<ClosingDiscountSettings> {
    const settings = await closingDiscountRepository.find(this.pool, venueId);
    if (!settings) throw ApiError.unauthorized();
    return settings;
  }

  async replace(userId: string, venueId: string, body: PutClosingDiscountRequest): Promise<ClosingDiscountSettings> {
    const steps: ClosingStep[] = body.steps.map((step) => ({ startsAt: step.starts_at, percent: step.percent }));
    const issues = stepIssues(steps);
    if (issues.length > 0) throw ApiError.validation(issues);
    const settings = await withTransaction(this.pool, async (client) => {
      if (!(await closingDiscountRepository.replace(client, venueId, body.enabled, steps))) return null;
      return closingDiscountRepository.find(client, venueId);
    });
    if (!settings) throw ApiError.unauthorized();
    this.logger.log(
      JSON.stringify({ event: 'closing_discount.updated', user_id: userId, enabled: settings.enabled, steps: settings.steps.length }),
    );
    return settings;
  }
}
