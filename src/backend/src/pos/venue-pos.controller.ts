import { Body, Controller, Get, Put } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { PosConnectionResponse, PutPosConnectionRequest, toPosConnectionResponse } from './pos.dto';
import { PosService } from './pos.service';

/** The venue's POS connection: only the admin (UC-1); the venue comes from the JWT. */
@Controller('v1/venue/pos-connection')
export class VenuePosController {
  constructor(private readonly pos: PosService) {}

  @Get()
  @Roles('admin')
  async get(@CurrentUser() user: AuthenticatedUser): Promise<PosConnectionResponse> {
    return toPosConnectionResponse(await this.pos.getConnection(user.venueId));
  }

  @Put()
  @Roles('admin')
  async put(@CurrentUser() user: AuthenticatedUser, @Body() body: PutPosConnectionRequest): Promise<PosConnectionResponse> {
    return toPosConnectionResponse(await this.pos.connect(user.userId, user.venueId, body.account, body.token));
  }
}
