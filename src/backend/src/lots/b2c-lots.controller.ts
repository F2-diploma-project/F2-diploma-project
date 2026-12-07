import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiKeyAuth } from '../auth/access-policy';
import { LotResponse, LotsFeedQuery, toLotResponse } from './lots.dto';
import { LotsService } from './lots.service';
import { lotIdPipe } from './venue-lots.controller';

/** Lots for the B2C module (contracts/b2c-contract.yaml), authenticated by `X-API-Key`. */
@Controller('v1/lots')
@ApiKeyAuth()
export class B2cLotsController {
  constructor(private readonly lots: LotsService) {}

  /** Registered before `:lotId`; the UUID pipe also keeps "feed" from being read as an id. */
  @Get('feed')
  async feed(
    @Query() query: LotsFeedQuery,
  ): Promise<{ items: LotResponse[]; next_cursor: string | null; server_time: string }> {
    const page = await this.lots.feed(query.updated_since, query.cursor, query.limit);
    return { items: page.items.map(toLotResponse), next_cursor: page.nextCursor, server_time: page.serverTime };
  }

  @Get(':lotId')
  async get(@Param('lotId', lotIdPipe) lotId: string): Promise<LotResponse> {
    return toLotResponse(await this.lots.getPublished(lotId));
  }
}
