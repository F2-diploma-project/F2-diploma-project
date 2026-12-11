import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { CatalogService } from './catalog.service';
import { VenueCategoriesController, VenueMenuItemsController } from './venue-catalog.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [VenueCategoriesController, VenueMenuItemsController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
