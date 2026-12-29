import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { Env } from '../config/env';
import { DatabaseModule } from '../database/database.module';
import { RedisModule } from '../redis/redis.module';
import { AppThrottlerGuard } from '../throttling/app-throttler.guard';
import { RedisThrottlerStorage } from '../throttling/redis-throttler.storage';
import { ThrottlingStorageModule } from '../throttling/throttling-storage.module';
import { AuthController, OwnerSessionController } from './auth.controller';
import { ApiKeyGuard } from './api-key.guard';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PasswordHasher } from './password-hasher';
import { RolesGuard } from './roles.guard';
import { ACCESS_TOKEN_TTL_SECONDS, TokenService } from './token.service';
import { UnknownLoginLockout } from './unknown-login-lockout';

/** Default limit: 100 requests a minute per user (SRS-NFR-SEC-03). */
const REQUESTS_PER_MINUTE = 100;

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        privateKey: config.get('JWT_PRIVATE_KEY', { infer: true }),
        publicKey: config.get('JWT_PUBLIC_KEY', { infer: true }),
        signOptions: { algorithm: 'RS256', expiresIn: ACCESS_TOKEN_TTL_SECONDS },
        verifyOptions: { algorithms: ['RS256'] },
      }),
    }),
    ThrottlerModule.forRootAsync({
      imports: [ThrottlingStorageModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: [{ name: 'default', limit: REQUESTS_PER_MINUTE, ttl: 60_000 }],
        storage,
      }),
    }),
  ],
  controllers: [AuthController, OwnerSessionController],
  providers: [
    AuthService,
    PasswordHasher,
    TokenService,
    UnknownLoginLockout,
    // Order matters: who is calling → how often → may this role call the route.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ApiKeyGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [PasswordHasher],
})
export class AuthModule {}
