import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import {
  CreateLotRequest,
  ListVenueLotsQuery,
  toVenueLotResponse,
  UpdateLotRequest,
  VenueLotResponse,
} from './lots.dto';
import { LotsService } from './lots.service';

export const lotIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'lotId', issue: 'must be a UUID' }]),
});

/** Venue lots for the staff app (`x-required-roles: [admin, cashier]`). */
@Controller('v1/venue/lots')
@Roles('admin', 'cashier')
export class VenueLotsController {
  constructor(private readonly lots: LotsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListVenueLotsQuery,
  ): Promise<{ items: VenueLotResponse[]; next_cursor: string | null }> {
    const page = await this.lots.list(user.venueId, query.status, query.cursor, query.limit);
    return { items: page.items.map((lot) => toVenueLotResponse(lot, user.role)), next_cursor: page.nextCursor };
  }

  @Post()
  async create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateLotRequest): Promise<VenueLotResponse> {
    return toVenueLotResponse(await this.lots.create(user.userId, user.venueId, body), user.role);
  }

  @Get(':lotId')
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotResponse> {
    return toVenueLotResponse(await this.lots.get(user.userId, user.venueId, lotId), user.role);
  }

  @Patch(':lotId')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
    @Body() body: UpdateLotRequest,
  ): Promise<VenueLotResponse> {
    return toVenueLotResponse(await this.lots.update(user.userId, user.venueId, lotId, body), user.role);
  }

  @Post(':lotId/publish')
  @HttpCode(HttpStatus.OK)
  async publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotResponse> {
    return toVenueLotResponse(await this.lots.publish(user.userId, user.venueId, lotId), user.role);
  }

  @Post(':lotId/withdraw')
  @HttpCode(HttpStatus.OK)
  async withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotResponse> {
    return toVenueLotResponse(await this.lots.withdraw(user.userId, user.venueId, lotId), user.role);
  }

  @Post(':lotId/unpublish')
  @HttpCode(HttpStatus.OK)
  async unpublish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('lotId', lotIdPipe) lotId: string,
  ): Promise<VenueLotResponse> {
    return toVenueLotResponse(await this.lots.unpublish(user.userId, user.venueId, lotId), user.role);
  }
}
