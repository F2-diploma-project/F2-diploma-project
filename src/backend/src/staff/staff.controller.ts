import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import {
  CreateCashierRequest,
  ListStaffQuery,
  StaffResponse,
  toStaffResponse,
  UpdateStaffRequest,
} from './staff.dto';
import { StaffService } from './staff.service';

const staffIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiError.validation([{ field: 'staffId', issue: 'must be a UUID' }]),
});

@Controller('v1/venue/staff')
@Roles('admin')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListStaffQuery): Promise<{ items: StaffResponse[] }> {
    const items = await this.staff.list(user.venueId, query.is_active);
    return { items: items.map(toStaffResponse) };
  }

  @Post()
  async create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateCashierRequest): Promise<StaffResponse> {
    const created = await this.staff.createCashier(user.venueId, {
      login: body.login,
      displayName: body.display_name,
      password: body.password,
    });
    return toStaffResponse(created);
  }

  @Patch(':staffId')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('staffId', staffIdPipe) staffId: string,
    @Body() body: UpdateStaffRequest,
  ): Promise<StaffResponse> {
    if (body.is_active === undefined && body.display_name === undefined) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain is_active or display_name' }]);
    }
    const updated = await this.staff.update(user.userId, user.venueId, staffId, {
      isActive: body.is_active,
      displayName: body.display_name,
    });
    return toStaffResponse(updated);
  }

  @Post(':staffId/anonymize')
  @HttpCode(HttpStatus.NO_CONTENT)
  async anonymize(
    @CurrentUser() user: AuthenticatedUser,
    @Param('staffId', staffIdPipe) staffId: string,
  ): Promise<void> {
    await this.staff.anonymize(user.userId, user.venueId, staffId);
  }
}
