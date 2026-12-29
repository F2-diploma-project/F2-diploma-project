import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Put } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import { FiscalConnectionService } from './fiscal-connection.service';
import { FiscalConnectionResponse, PutFiscalConnectionRequest, toFiscalConnectionResponse } from './fiscal.dto';

/** The venue's cash register for fiscal receipts: only the admin; the venue comes from the JWT (UC-1 to UC-3). */
@Controller('v1/venue/fiscal-connection')
export class VenueFiscalController {
  constructor(private readonly connections: FiscalConnectionService) {}

  @Get()
  @Roles('admin')
  async get(@CurrentUser() user: AuthenticatedUser): Promise<FiscalConnectionResponse> {
    this.connections.assertEnabled();
    return toFiscalConnectionResponse(await this.connections.get(user.venueId));
  }

  @Put()
  @Roles('admin')
  async put(@CurrentUser() user: AuthenticatedUser, @Body() body: PutFiscalConnectionRequest): Promise<FiscalConnectionResponse> {
    this.connections.assertEnabled();
    if (body.license_key !== undefined && body.pin_code !== undefined) {
      const connection = await this.connections.connect(user.userId, user.venueId, body.license_key, body.pin_code, body.enabled ?? true);
      return toFiscalConnectionResponse(connection);
    }
    if (body.enabled === undefined) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain license_key and pin_code, or enabled' }]);
    }
    return toFiscalConnectionResponse(await this.connections.setEnabled(user.userId, user.venueId, body.enabled));
  }

  @Delete()
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    this.connections.assertEnabled();
    await this.connections.disconnect(user.userId, user.venueId);
  }
}
