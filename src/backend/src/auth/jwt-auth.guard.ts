import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../common/api-error';
import { HttpRequest } from '../common/http-types';
import { API_KEY_KEY, IS_PUBLIC_KEY } from './access-policy';
import { TokenService } from './token.service';

/** Requires a valid `Authorization: Bearer <access token>` on every route not marked @Public() or @ApiKeyAuth(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true) return true;
    if (this.reflector.getAllAndOverride<boolean | undefined>(API_KEY_KEY, targets) === true) return true;

    const request = context.switchToHttp().getRequest<HttpRequest>();
    const [scheme, token] = (request.header('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw ApiError.unauthorized();

    const user = await this.tokens.verifyAccessToken(token);
    if (!user) throw ApiError.unauthorized();
    request.user = user;
    return true;
  }
}
