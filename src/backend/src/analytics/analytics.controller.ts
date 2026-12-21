import { Controller, Get, Query, Res } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import type { HttpResponse } from '../common/http-types';
import { AnalyticsSummary, PeriodQuery, SalesJournal, SalesQuery, SalesTrend, ShiftReport, ShiftReportQuery, SummaryQuery } from './analytics.dto';
import { AnalyticsService } from './analytics.service';

/** Venue analytics and the record of lots put on sale: admin only (role model, tema2 §1). */
@Controller('v1/venue/analytics')
@Roles('admin')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('summary')
  summary(@CurrentUser() user: AuthenticatedUser, @Query() query: SummaryQuery): Promise<AnalyticsSummary> {
    return this.analytics.summary(user.venueId, query.period);
  }

  @Get('sales-trend')
  salesTrend(@CurrentUser() user: AuthenticatedUser, @Query() query: PeriodQuery): Promise<SalesTrend> {
    return this.analytics.salesTrend(user.venueId, query.from, query.to);
  }

  @Get('sales')
  sales(@CurrentUser() user: AuthenticatedUser, @Query() query: SalesQuery): Promise<SalesJournal> {
    return this.analytics.sales(user.venueId, query.from, query.to, query.cursor, query.limit);
  }

  @Get('shift-report')
  shiftReport(@CurrentUser() user: AuthenticatedUser, @Query() query: ShiftReportQuery): Promise<ShiftReport> {
    return this.analytics.shiftReport(user.venueId, query.date);
  }

  @Get('export')
  async exportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PeriodQuery,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<string> {
    const file = await this.analytics.exportCsv(user.venueId, query.from, query.to);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return file.csv;
  }
}
