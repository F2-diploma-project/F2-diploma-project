import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { MeController } from '../venue/me.controller';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [DatabaseModule, AuthModule, LotsModule],
  controllers: [StaffController, MeController],
  providers: [StaffService],
})
export class StaffModule {}
