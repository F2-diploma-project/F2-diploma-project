import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { B2cLotsController } from './b2c-lots.controller';
import { LotsService } from './lots.service';
import { SurpriseService } from './surprise/surprise.service';
import { VenueLotsController } from './venue-lots.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [VenueLotsController, B2cLotsController],
  providers: [LotsService, SurpriseService],
  exports: [LotsService],
})
export class LotsModule {}
