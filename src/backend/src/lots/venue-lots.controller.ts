import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { ListVenueLotsQuery, toVenueLotResponse } from './lots.dto';
import { LotsService } from './lots.service';
import type { CreateBody, UpdateBody } from './surprise/surprise-body.pipe';
import { CreateLotBodyPipe, UpdateLotBodyPipe } from './surprise/surprise-body.pipe';
import type { VenueLotWithSurprise } from './surprise/surprise-response';
import { SurpriseService } from './surprise/surprise.service';

export const lotIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'lotId', issue: 'must be a UUID' }]),
});

/** Venue lots for the staff app (`x-required-roles: [admin, cashier]`). */
@Controller('v1/venue/lots')
@Roles('admin', 'cashier')
export class VenueLotsController {
  constructor(
    private readonly lots: LotsService,
    private readonly surprises: SurpriseService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListVenueLotsQuery,
  ): Promise<{ items: VenueLotWithSurprise[]; next_cursor: string | null }> {
    const page = await this.lots.list(user.venueId, query.status, query.cursor, query.limit);
    return { items: await this.surprises.decorateVenue(page.items.map((lot) => toVenueLotResponse(lot, user.role))), next_cursor: page.nextCursor };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(CreateLotBodyPipe) input: CreateBody,
  ): Promise<VenueLotWithSurprise> {
    const lot =
      input.kind === 'surprise'
        ? await this.surprises.create(user.userId, user.venueId, input.body)
        : await this.lots.create(user.userId, user.venueId, input.body);
    return this.surprises.decorateVenueOne(toVenueLotResponse(lot, user.role));
  }

  @Get(':lotId')
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotWithSurprise> {
    return this.surprises.decorateVenueOne(toVenueLotResponse(await this.lots.get(user.userId, user.venueId, lotId), user.role));
  }

  @Patch(':lotId')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
    @Body(UpdateLotBodyPipe) input: UpdateBody,
  ): Promise<VenueLotWithSurprise> {
    const lot =
      input.kind === 'surprise'
        ? await this.surprises.update(user.userId, user.venueId, lotId, input.body)
        : await this.lots.update(user.userId, user.venueId, lotId, input.body);
    return this.surprises.decorateVenueOne(toVenueLotResponse(lot, user.role));
  }

  /** Only a draft (409 LOT_NOT_DRAFT otherwise); another venue's lot is 404 like a missing one. */
  @Delete(':lotId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('lotId', lotIdPipe) lotId: string): Promise<void> {
    await this.lots.remove(user.userId, user.venueId, lotId);
  }

  @Post(':lotId/publish')
  @HttpCode(HttpStatus.OK)
  async publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotWithSurprise> {
    return this.surprises.decorateVenueOne(toVenueLotResponse(await this.lots.publish(user.userId, user.venueId, lotId), user.role));
  }

  @Post(':lotId/withdraw')
  @HttpCode(HttpStatus.OK)
  async withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotWithSurprise> {
    return this.surprises.decorateVenueOne(toVenueLotResponse(await this.lots.withdraw(user.userId, user.venueId, lotId), user.role));
  }

  @Post(':lotId/unpublish')
  @HttpCode(HttpStatus.OK)
  async unpublish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotWithSurprise> {
    return this.surprises.decorateVenueOne(toVenueLotResponse(await this.lots.unpublish(user.userId, user.venueId, lotId), user.role));
  }
}
