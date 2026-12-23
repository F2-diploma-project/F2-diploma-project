import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { LotsModule } from '../lots/lots.module';
import { RedemptionModule } from '../redemption/redemption.module';
import { MeController } from '../venue/me.controller';
import { PricingSettingsController } from '../venue/pricing-settings.controller';
import { PricingSettingsService } from '../venue/pricing-settings.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [DatabaseModule, AuthModule, LotsModule, RedemptionModule],
  controllers: [StaffController, MeController, PricingSettingsController],
  providers: [StaffService, PricingSettingsService],
})
export class StaffModule {}
