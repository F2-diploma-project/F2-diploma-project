import type { FiscalSession } from '../fiscal/fiscal-provider.port';
import { CashierSessionCache } from './cashier-session.cache';

const HOUR = 60 * 60 * 1000;

describe('cashier session cache (D6)', () => {
  let now: number;
  let cache: CashierSessionCache;
  let signIns: number;
  const signIn = (): Promise<FiscalSession> => {
    signIns += 1;
    return Promise.resolve({ accessToken: `token-${String(signIns)}`, expiresAt: new Date(now + 8 * HOUR) });
  };

  beforeEach(() => {
    now = Date.parse('2026-12-29T10:00:00Z');
    signIns = 0;
    cache = new CashierSessionCache(() => now);
  });

  it('signs in once and reuses the session of the same connection version', async () => {
    const first = await cache.get('venue-1', 1, signIn);
    const second = await cache.get('venue-1', 1, signIn);

    expect(second).toBe(first);
    expect(signIns).toBe(1);
  });

  it('signs in again after the connection was replaced (new version)', async () => {
    await cache.get('venue-1', 1, signIn);
    const next = await cache.get('venue-1', 2, signIn);

    expect(next.accessToken).toBe('token-2');
  });

  it('signs in again shortly before the token expires', async () => {
    await cache.get('venue-1', 1, signIn);
    now += 8 * HOUR - 30 * 1000;

    expect((await cache.get('venue-1', 1, signIn)).accessToken).toBe('token-2');
  });

  it('forgets a session the provider rejected', async () => {
    await cache.get('venue-1', 1, signIn);
    cache.invalidate('venue-1');

    expect((await cache.get('venue-1', 1, signIn)).accessToken).toBe('token-2');
  });

  it('keeps venues apart', async () => {
    await cache.get('venue-1', 1, signIn);
    await cache.get('venue-2', 1, signIn);

    expect(signIns).toBe(2);
  });
});
