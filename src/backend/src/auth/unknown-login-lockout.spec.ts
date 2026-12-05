import { Redis } from 'ioredis';
import { UnknownLoginLockout } from './unknown-login-lockout';

describe('UnknownLoginLockout', () => {
  it('skips the counter instead of failing when Redis is unavailable', async () => {
    const broken = new Proxy({} as Redis, {
      get: () => () => {
        throw new Error('Stream isn\'t writeable and enableOfflineQueue options is false');
      },
    });
    const lockout = new UnknownLoginLockout(broken);

    await expect(lockout.registerAttempt('ghost.user')).resolves.toBeUndefined();
  });
});
