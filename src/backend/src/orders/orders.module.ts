import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { B2cOrdersController } from './b2c-orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [DatabaseModule, LotsModule],
  controllers: [B2cOrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
