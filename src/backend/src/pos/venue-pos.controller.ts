import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Put } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import {
  PosConnectionResponse,
  PosImportRunResponse,
  PutPosConnectionRequest,
  SETTINGS_FIELDS,
  toPosConnectionResponse,
  toPosImportRunResponse,
} from './pos.dto';
import { PosService } from './pos.service';

/** The venue's POS connection and its import journal: only the admin (UC-1, 2, 3, 6, 10); the venue comes from the JWT. */
@Controller('v1/venue/pos-connection')
export class VenuePosController {
  constructor(private readonly pos: PosService) {}

  @Get()
  @Roles('admin')
  async get(@CurrentUser() user: AuthenticatedUser): Promise<PosConnectionResponse> {
    return toPosConnectionResponse(await this.pos.getConnection(user.venueId));
  }

  /** With `account` + `token`: connect or replace the key; without them: change the settings. */
  @Put()
  @Roles('admin')
  async put(@CurrentUser() user: AuthenticatedUser, @Body() body: PutPosConnectionRequest): Promise<PosConnectionResponse> {
    const settingsGiven = SETTINGS_FIELDS.filter((field) => body[field] !== undefined);
    if (body.account !== undefined && body.token !== undefined) {
      if (settingsGiven.length > 0) {
        throw ApiError.validation(settingsGiven.map((field) => ({ field, issue: 'cannot be changed together with the key' })));
      }
      return toPosConnectionResponse(await this.pos.connect(user.userId, user.venueId, body.account, body.token));
    }
    if (settingsGiven.length === 0) {
      throw ApiError.validation([{ field: 'body', issue: 'must contain account and token, or at least one setting' }]);
    }
    const connection = await this.pos.updateSettings(user.userId, user.venueId, {
      importTime: body.import_time,
      pickupFrom: body.pickup_from,
      pickupTo: body.pickup_to,
      publishImmediately: body.publish_immediately,
    });
    return toPosConnectionResponse(connection);
  }

  @Delete()
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.pos.disconnect(user.userId, user.venueId);
  }

  @Post('imports')
  @Roles('admin')
  @HttpCode(HttpStatus.ACCEPTED)
  async importNow(@CurrentUser() user: AuthenticatedUser): Promise<{ id: string }> {
    return { id: await this.pos.importNow(user.userId, user.venueId) };
  }

  @Get('imports')
  @Roles('admin')
  async imports(@CurrentUser() user: AuthenticatedUser): Promise<{ items: PosImportRunResponse[] }> {
    return { items: (await this.pos.listImports(user.venueId)).map(toPosImportRunResponse) };
  }
}
