import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import { PG_POOL } from '../database/database.module';
import { API_KEY_KEY } from './access-policy';
import { ApiClient, findActiveApiKeyId } from './api-keys';

/** Longer values are rejected before hashing (a generated key is 47 characters). */
const KEY_MAX_LENGTH = 200;

/** Checks `X-API-Key` on @ApiKeyAuth() routes; a revoked key is refused from the next request on. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly reflector: Reflector,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(API_KEY_KEY, targets) !== true) return true;

    const request = context.switchToHttp().getRequest<HttpRequest>();
    const key = request.header('x-api-key');
    const keyId = key && key.length <= KEY_MAX_LENGTH ? await findActiveApiKeyId(this.pool, key) : null;
    if (keyId === null) {
      this.logger.warn(JSON.stringify({ event: 'api_key.rejected', ip: request.ip ?? null }));
      throw ApiError.unauthorized();
    }
    const client: ApiClient = { keyId };
    request.apiClient = client;
    return true;
  }
}
