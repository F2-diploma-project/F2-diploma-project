import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateWorkerEnv } from './config/env';
import { DatabaseModule } from './database/database.module';
import { RecognitionWorkerModule } from './recognition-worker/recognition-worker.module';
import { RedisModule } from './redis/redis.module';

/** Root of the recognition Worker process: no HTTP, no AuthModule, no AppModule. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateWorkerEnv }),
    DatabaseModule,
    RedisModule,
    RecognitionWorkerModule,
  ],
})
export class WorkerModule {}
