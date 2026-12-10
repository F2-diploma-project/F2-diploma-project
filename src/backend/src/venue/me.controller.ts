import { Controller, Get, Inject } from '@nestjs/common';
import { Pool } from 'pg';
import type { AuthenticatedUser, Role } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { PG_POOL } from '../database/database.module';
import { LotsService } from '../lots/lots.service';
import { RedemptionService } from '../redemption/redemption.service';

export interface MeResponse {
  staff: { id: string; login: string; display_name: string; role: Role };
  venue: { name: string; photo_url: string | null };
}

export interface TodaySummaryResponse {
  date: string;
  published_lots: number;
  redeemed_orders: number;
}

interface MeRow {
  id: string;
  login: string;
  display_name: string;
  role: Role;
  venue_name: string;
}

@Controller('v1/venue/me')
@Roles('admin', 'cashier')
export class MeController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly lots: LotsService,
    private readonly redemption: RedemptionService,
  ) {}

  @Get()
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<MeResponse> {
    const result = await this.pool.query<MeRow>(
      `SELECT u.id, u.login, u.display_name, u.role, v.name AS venue_name
       FROM users u JOIN venues v ON v.id = u.venue_id
       WHERE u.venue_id = $1 AND u.id = $2`,
      [user.venueId, user.userId],
    );
    const row = result.rows[0];
    if (!row) throw ApiError.unauthorized();
    return {
      staff: { id: row.id, login: row.login, display_name: row.display_name, role: row.role },
      // The venues table has no photo column yet (design doc table 2.33), so the contract's nullable field is null.
      venue: { name: row.venue_name, photo_url: null },
    };
  }

  @Get('today')
  async getToday(@CurrentUser() user: AuthenticatedUser): Promise<TodaySummaryResponse> {
    const result = await this.pool.query<{ today: string }>(
      `SELECT to_char((now() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS today
       FROM venues WHERE id = $1`,
      [user.venueId],
    );
    const row = result.rows[0];
    if (!row) throw ApiError.unauthorized();
    const [publishedLots, redeemedOrders] = await Promise.all([
      this.lots.countPublishedToday(user.venueId, user.userId),
      this.redemption.countRedeemedToday(user.venueId, user.userId),
    ]);
    return { date: row.today, published_lots: publishedLots, redeemed_orders: redeemedOrders };
  }
}
