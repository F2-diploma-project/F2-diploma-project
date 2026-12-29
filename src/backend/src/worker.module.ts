import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ignoreEnvFile, validateWorkerEnv } from './config/env';
import { ClosingDiscountWorkerModule } from './closing-discount-worker/closing-discount-worker.module';
import { DatabaseModule } from './database/database.module';
import { FiscalWorkerModule } from './fiscal-worker/fiscal-worker.module';
import { PosWorkerModule } from './pos-worker/pos-worker.module';
import { RecognitionWorkerModule } from './recognition-worker/recognition-worker.module';
import { RedisModule } from './redis/redis.module';

/** Root of the Worker process (recognition, POS imports, the closing discount and fiscal receipts): no HTTP, no AuthModule, no AppModule. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateWorkerEnv, ignoreEnvFile: ignoreEnvFile() }),
    DatabaseModule,
    RedisModule,
    RecognitionWorkerModule,
    PosWorkerModule,
    ClosingDiscountWorkerModule,
    FiscalWorkerModule,
  ],
})
export class WorkerModule {}
