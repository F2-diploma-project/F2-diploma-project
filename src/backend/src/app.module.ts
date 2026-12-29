import { AnalyticsModule } from './analytics/analytics.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { FiscalModule } from './fiscal/fiscal.module';
import { ignoreEnvFile, validateEnv } from './config/env';
import { HealthModule } from './health/health.module';
import { LotsModule } from './lots/lots.module';
import { OrdersModule } from './orders/orders.module';
import { PosModule } from './pos/pos.module';
import { NetworkModule } from './network/network.module';
import { PlatformModule } from './platform/platform.module';
import { RecognitionModule } from './recognition/recognition.module';
import { RedemptionModule } from './redemption/redemption.module';
import { StaffModule } from './staff/staff.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv, ignoreEnvFile: ignoreEnvFile() }),
    HealthModule,
    AuthModule,
    StaffModule,
    CatalogModule,
    LotsModule,
    OrdersModule,
    RedemptionModule,
    RecognitionModule,
    PlatformModule,
    NetworkModule,
    AnalyticsModule,
    PosModule,
    FiscalModule,
  ],
})
export class AppModule {}
