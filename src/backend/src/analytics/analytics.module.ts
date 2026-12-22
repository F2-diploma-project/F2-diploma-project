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
})
export class AnalyticsModule {}
