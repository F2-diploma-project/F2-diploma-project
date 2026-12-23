import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { B2cLotsController } from './b2c-lots.controller';
import { LotsService } from './lots.service';
import { LotMediaController } from './surprise/lot-media.controller';
import { SurprisePhotoService } from './surprise/surprise-photo.service';
import { SurpriseService } from './surprise/surprise.service';
import { VenueSurpriseController } from './surprise/venue-surprise.controller';
import { VenueLotsController } from './venue-lots.controller';

@Module({
  imports: [DatabaseModule, StorageModule],
  controllers: [LotMediaController, VenueSurpriseController, VenueLotsController, B2cLotsController],
  providers: [LotsService, SurpriseService, SurprisePhotoService],
  exports: [LotsService],
})
export class LotsModule {}
