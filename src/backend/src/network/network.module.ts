import { Module } from '@nestjs/common';
import { AnalyticsCache } from '../analytics/analytics-cache';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { RedisModule } from '../redis/redis.module';
import { NetworkAnalyticsRepository } from './network-analytics.repository';
import { NetworkController, PlatformNetworksController } from './network.controller';
import { NetworkService } from './network.service';

/** «Мережа закладів» (PRD 7): the operator's network routes and the owner's network routes. */
@Module({
  imports: [DatabaseModule, RedisModule, AuthModule],
  controllers: [PlatformNetworksController, NetworkController],
  providers: [NetworkService, NetworkAnalyticsRepository, AnalyticsCache],
})
export class NetworkModule {}
