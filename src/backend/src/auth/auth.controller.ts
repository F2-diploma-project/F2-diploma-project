import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from './access-policy';
import { LoginRequest, RefreshRequest } from './auth.dto';
import { AuthService } from './auth.service';
import { TokenPair } from './token.service';

/** Anonymous auth routes: 30 requests a minute per IP address (design doc 2.4.2). */
export const ANONYMOUS_AUTH_LIMIT = 30;

@Controller('v1/auth')
@Public()
@Throttle({ default: { limit: ANONYMOUS_AUTH_LIMIT, ttl: 60_000 } })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() body: LoginRequest): Promise<TokenPair> {
    return this.auth.login(body.login, body.password);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() body: RefreshRequest): Promise<TokenPair> {
    return this.auth.refresh(body.refresh_token);
  }

  /** Always 204, so the answer does not reveal whether the session existed. */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Body() body: RefreshRequest): Promise<void> {
    return this.auth.logout(body.refresh_token);
  }
}
