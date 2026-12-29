import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RedisModule } from '../redis/redis.module';
import { AnalyticsCache } from './analytics-cache';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsRepository } from './analytics.repository';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [DatabaseModule, RedisModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsCache, AnalyticsRepository, AnalyticsService],
  // A give-out sent late from a phone without a connection drops the venue's cached figures (PRD 8, FR-8.21).
  exports: [AnalyticsCache],
})
export class AnalyticsModule {}
