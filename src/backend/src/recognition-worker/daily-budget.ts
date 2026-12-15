import type { Redis } from 'ioredis';

const BUDGET_TIME_ZONE = 'America/Los_Angeles';
const KEY_TTL_SECONDS = 172_800;
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUDGET_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The Gemini day starts at midnight in Los Angeles (08:00Z in winter, 07:00Z in summer). */
export function dayKey(now: Date): string {
  return `gemini:daily:${dayFormat.format(now)}`;
}

/** The project's own daily limit was reached: there is no call left today. Never retried. */
export class DailyLimitReachedError extends Error {
  constructor(message = 'Daily Gemini call limit is reached') {
    super(message);
    this.name = 'DailyLimitReachedError';
  }
}

/** A daily counter in Redis. Every call attempt, retries included, takes one unit before it is made. */
export class DailyBudget {
  constructor(
    private readonly redis: Redis,
    private readonly limit: number,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Takes one unit atomically; true when the call is still within the limit. Refused attempts are counted too. */
  async take(): Promise<boolean> {
    const key = dayKey(this.clock());
    const results = await this.redis.multi().incr(key).expire(key, KEY_TTL_SECONDS).exec();
    const used = Number(results?.[0]?.[1]);
    if (!Number.isFinite(used)) throw new Error('Daily budget counter is unavailable');
    return used <= this.limit;
  }
}
