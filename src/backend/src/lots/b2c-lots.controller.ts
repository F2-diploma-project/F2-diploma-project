import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiKeyAuth } from '../auth/access-policy';
import { LotsFeedQuery, toLotResponse } from './lots.dto';
import { LotsService } from './lots.service';
import type { LotWithSurprise } from './surprise/surprise-response';
import { SurpriseService } from './surprise/surprise.service';
import { lotIdPipe } from './venue-lots.controller';

/** Lots for the B2C module (contracts/b2c-contract.yaml), authenticated by `X-API-Key`. */
@Controller('v1/lots')
@ApiKeyAuth()
export class B2cLotsController {
  constructor(
    private readonly lots: LotsService,
    private readonly surprises: SurpriseService,
  ) {}

  /** Registered before `:lotId`; the UUID pipe also keeps "feed" from being read as an id. */
  @Get('feed')
  async feed(
    @Query() query: LotsFeedQuery,
  ): Promise<{ items: LotWithSurprise[]; next_cursor: string | null; server_time: string }> {
    const page = await this.lots.feed(query.updated_since, query.cursor, query.limit);
    return {
      items: await this.surprises.decorateFeed(page.items.map(toLotResponse)),
      next_cursor: page.nextCursor,
      server_time: page.serverTime,
    };
  }

  @Get(':lotId')
  async get(@Param('lotId', lotIdPipe) lotId: string): Promise<LotWithSurprise> {
    const [lot] = await this.surprises.decorateFeed([toLotResponse(await this.lots.getPublished(lotId))]);
    if (!lot) throw new Error('decorateFeed lost a lot');
    return lot;
  }
}
