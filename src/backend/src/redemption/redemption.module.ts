import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ThrottlingStorageModule } from '../throttling/throttling-storage.module';
import { RedemptionController } from './redemption.controller';
import { RedemptionService } from './redemption.service';

@Module({
  imports: [DatabaseModule, ThrottlingStorageModule],
  controllers: [RedemptionController],
  providers: [RedemptionService],
  exports: [RedemptionService],
})
export class RedemptionModule {}
