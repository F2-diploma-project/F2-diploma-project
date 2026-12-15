import type { Redis } from 'ioredis';
import { DailyBudget, dayKey } from './daily-budget';

/** Just enough of ioredis for the budget: multi().incr().expire().exec(). */
class FakeRedis {
  readonly values = new Map<string, number>();
  readonly ttl = new Map<string, number>();
  multi() {
    const ops: Array<() => number> = [];
    const chain = {
      incr: (key: string) => {
        ops.push(() => {
          const next = (this.values.get(key) ?? 0) + 1;
          this.values.set(key, next);
          return next;
        });
        return chain;
      },
      expire: (key: string, seconds: number) => {
        ops.push(() => {
          this.ttl.set(key, seconds);
          return 1;
        });
        return chain;
      },
      exec: () => Promise.resolve(ops.map((op) => [null, op()] as [null, number])),
    };
    return chain;
  }
}

describe('daily budget', () => {
  describe('dayKey (America/Los_Angeles)', () => {
    it('changes exactly at 08:00:00Z in winter (PST)', () => {
      expect(dayKey(new Date('2026-01-15T07:59:59Z'))).toBe('gemini:daily:2026-01-14');
      expect(dayKey(new Date('2026-01-15T08:00:00Z'))).toBe('gemini:daily:2026-01-15');
    });

    it('changes exactly at 07:00:00Z in summer (PDT)', () => {
      expect(dayKey(new Date('2026-07-15T06:59:59Z'))).toBe('gemini:daily:2026-07-14');
      expect(dayKey(new Date('2026-07-15T07:00:00Z'))).toBe('gemini:daily:2026-07-15');
    });
  });

  function make(limit: number, start = '2026-01-15T10:00:00Z') {
    const redis = new FakeRedis();
    let now = new Date(start);
    const budget = new DailyBudget(redis as unknown as Redis, limit, () => now);
    return { redis, budget, setNow: (iso: string) => { now = new Date(iso); } };
  }

  it('with limit 3 allows calls 1-3 and refuses 4 and 5', async () => {
    const { budget } = make(3);
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(await budget.take());
    expect(results).toEqual([true, true, true, false, false]);
  });

  it('counts refused attempts too and keeps the key for 172800 seconds', async () => {
    const { budget, redis } = make(1);
    await budget.take();
    await budget.take();
    expect(redis.values.get('gemini:daily:2026-01-15')).toBe(2);
    expect(redis.ttl.get('gemini:daily:2026-01-15')).toBe(172800);
  });

  it('starts from zero after midnight in Los Angeles', async () => {
    const { budget, setNow } = make(1, '2026-01-15T07:59:00Z');
    expect(await budget.take()).toBe(true);
    expect(await budget.take()).toBe(false);
    setNow('2026-01-15T08:00:00Z');
    expect(await budget.take()).toBe(true);
  });
});
