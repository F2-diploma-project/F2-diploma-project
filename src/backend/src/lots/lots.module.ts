import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { LotsService } from './lots.service';
import { VenueLotsController } from './venue-lots.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [VenueLotsController],
  providers: [LotsService],
  exports: [LotsService],
})
export class LotsModule {}
