import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Delete, Query, Res } from '@nestjs/common';
import type { OperatorUser, OwnerContext } from '../auth/access-policy';
import { CurrentOperator, CurrentOwner, OwnerAccess, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import type { HttpResponse } from '../common/http-types';
import { PeriodQuery } from '../analytics/analytics.dto';
import { ResetPasswordRequest, NewAdminRequest } from '../platform/platform.dto';
import { toClosingDiscountResponse, type ClosingDiscountResponse } from '../venue/closing-discount.dto';
import {
  AddNetworkVenueRequest,
  CopyClosingDiscountRequest,
  NetworkNameRequest,
  NetworkSalesQuery,
  NetworkSummaryQuery,
  RenameNetworkRequest,
  type NetworkDetailResponse,
  type NetworkListItemResponse,
  type NetworkOwnerResponse,
  type NetworkSummaryResponse,
  type OwnerNetworkResponse,
} from './network.dto';
import { NetworkService, type NetworkSalesJournal } from './network.service';

/** A path id that must be a UUID; anything else is a 400 naming the field. */
function uuidParam(field: string): ParseUUIDPipe {
  return new ParseUUIDPipe({ exceptionFactory: () => ApiError.validation([{ field, issue: 'must be a UUID' }]) });
}

/** The platform operator builds networks: venues and owners (PRD 7, FR-NET-01…03). */
@Controller('v1/platform/networks')
@Roles('operator')
export class PlatformNetworksController {
  constructor(private readonly networks: NetworkService) {}

  @Get()
  async list(): Promise<{ items: NetworkListItemResponse[] }> {
    return { items: await this.networks.list() };
  }

  @Post()
  create(@CurrentOperator() operator: OperatorUser, @Body() body: NetworkNameRequest): Promise<NetworkDetailResponse> {
    return this.networks.create(operator, body.name);
  }

  @Get(':networkId')
  get(@Param('networkId', uuidParam('networkId')) networkId: string): Promise<NetworkDetailResponse> {
    return this.networks.detail(networkId);
  }

  @Patch(':networkId')
  rename(
    @CurrentOperator() operator: OperatorUser,
    @Param('networkId', uuidParam('networkId')) networkId: string,
    @Body() body: RenameNetworkRequest,
  ): Promise<NetworkDetailResponse> {
    return this.networks.rename(operator, networkId, body.name, body.version);
  }

  @Post(':networkId/venues')
  @HttpCode(HttpStatus.OK)
  addVenue(
    @CurrentOperator() operator: OperatorUser,
    @Param('networkId', uuidParam('networkId')) networkId: string,
    @Body() body: AddNetworkVenueRequest,
  ): Promise<NetworkDetailResponse> {
    return this.networks.addVenue(operator, networkId, body.venue_id);
  }

  @Delete(':networkId/venues/:venueId')
  removeVenue(
    @CurrentOperator() operator: OperatorUser,
    @Param('networkId', uuidParam('networkId')) networkId: string,
    @Param('venueId', uuidParam('venueId')) venueId: string,
  ): Promise<NetworkDetailResponse> {
    return this.networks.removeVenue(operator, networkId, venueId);
  }

  @Post(':networkId/owners')
  addOwner(
    @CurrentOperator() operator: OperatorUser,
    @Param('networkId', uuidParam('networkId')) networkId: string,
    @Body() body: NewAdminRequest,
  ): Promise<NetworkOwnerResponse> {
    return this.networks.addOwner(operator, networkId, body);
  }

  @Post(':networkId/owners/:userId/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetOwnerPassword(
    @CurrentOperator() operator: OperatorUser,
    @Param('networkId', uuidParam('networkId')) networkId: string,
    @Param('userId', uuidParam('userId')) userId: string,
    @Body() body: ResetPasswordRequest,
  ): Promise<void> {
    return this.networks.resetOwnerPassword(operator, networkId, userId, body.password);
  }

  @Post(':networkId/owners/:userId/deactivate')
  @HttpCode(HttpStatus.OK)
  deactivateOwner(
    @CurrentOperator() operator: OperatorUser,
    @Param('networkId', uuidParam('networkId')) networkId: string,
    @Param('userId', uuidParam('userId')) userId: string,
  ): Promise<NetworkOwnerResponse> {
    return this.networks.deactivateOwner(operator, networkId, userId);
  }
}

/** A network owner's own network, in either mode (PRD 7, FR-NET-07…11). */
@Controller('v1/network')
@OwnerAccess()
export class NetworkController {
  constructor(private readonly networks: NetworkService) {}

  @Get()
  get(@CurrentOwner() owner: OwnerContext): Promise<OwnerNetworkResponse> {
    return this.networks.ownerNetwork(owner);
  }

  @Get('analytics/summary')
  summary(@CurrentOwner() owner: OwnerContext, @Query() query: NetworkSummaryQuery): Promise<NetworkSummaryResponse> {
    return this.networks.summary(owner, query.period);
  }

  @Get('analytics/sales')
  sales(@CurrentOwner() owner: OwnerContext, @Query() query: NetworkSalesQuery): Promise<NetworkSalesJournal> {
    return this.networks.sales(owner, query);
  }

  @Get('analytics/export')
  async exportCsv(
    @CurrentOwner() owner: OwnerContext,
    @Query() query: PeriodQuery,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<string> {
    const file = await this.networks.exportCsv(owner, query.from, query.to);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return file.csv;
  }

  @Get('closing-discount')
  async closingDiscounts(@CurrentOwner() owner: OwnerContext): Promise<{ items: { venue_id: string; rule: ClosingDiscountResponse }[] }> {
    const items = await this.networks.closingDiscounts(owner);
    return { items: items.map((item) => ({ venue_id: item.venueId, rule: toClosingDiscountResponse(item.rule) })) };
  }

  @Post('closing-discount/copy')
  @HttpCode(HttpStatus.OK)
  async copyClosingDiscount(
    @CurrentOwner() owner: OwnerContext,
    @Body() body: CopyClosingDiscountRequest,
  ): Promise<{ updated_venues_count: number; rule: ClosingDiscountResponse }> {
    const result = await this.networks.copyClosingDiscount(owner, body.from_venue_id);
    return { updated_venues_count: result.updated_venues_count, rule: toClosingDiscountResponse(result.rule) };
  }
}
