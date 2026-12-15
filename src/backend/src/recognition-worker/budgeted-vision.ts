import { Logger } from '@nestjs/common';
import { DailyBudget, DailyLimitReachedError } from './daily-budget';
import type { VisionPort, VisionRecognizeInput, VisionRecognizeResult } from './vision/vision.port';

/** The provider adapter itself, before the budget wrapper. `VISION_PORT` is the wrapped one. */
export const RAW_VISION_PORT = Symbol('RAW_VISION_PORT');

/**
 * Takes one unit of the daily budget before every call, retries included, and logs each call.
 * The log carries the job id, duration and token counts: never the photo, the menu or the key.
 */
export class BudgetedVision implements VisionPort {
  private readonly logger = new Logger('VisionCall');

  constructor(
    private readonly inner: VisionPort,
    private readonly budget: DailyBudget,
  ) {}

  async recognize(input: VisionRecognizeInput): Promise<VisionRecognizeResult> {
    if (!(await this.budget.take())) throw new DailyLimitReachedError();
    const started = Date.now();
    try {
      const result = await this.inner.recognize(input);
      this.logger.log(
        JSON.stringify({
          event: 'vision.call',
          job_id: input.jobId,
          outcome: 'ok',
          duration_ms: Date.now() - started,
          prompt_tokens: result.usage?.promptTokens ?? null,
          candidates_tokens: result.usage?.candidatesTokens ?? null,
        }),
      );
      return result;
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'vision.call',
          job_id: input.jobId,
          outcome: 'error',
          error_name: error instanceof Error ? error.name : 'Error',
          duration_ms: Date.now() - started,
          prompt_tokens: null,
          candidates_tokens: null,
        }),
      );
      throw error;
    }
  }
}
