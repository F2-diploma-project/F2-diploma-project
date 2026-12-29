import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ClosingDiscountScheduler } from './closing-discount.scheduler';
import { ClosingDiscountUseCase } from './closing-discount.use-case';

/** «Знижка до закриття» in the Worker process (PRD 6): the every-minute pass that lowers lot prices. */
@Module({
  imports: [DatabaseModule],
  providers: [ClosingDiscountUseCase, ClosingDiscountScheduler],
})
export class ClosingDiscountWorkerModule {}
