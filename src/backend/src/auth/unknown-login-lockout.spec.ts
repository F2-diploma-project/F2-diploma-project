import { Redis } from 'ioredis';
import { UnknownLoginLockout } from './unknown-login-lockout';

describe('UnknownLoginLockout', () => {
  it('skips the counter instead of failing when Redis is unavailable', async () => {
    // lazyConnect: the client never opens a connection; the first command fails the way an unreachable Redis does.
    const broken = new Redis({ lazyConnect: true });
    jest.spyOn(broken, 'pttl').mockImplementation(() => {
      throw new Error('Stream isn\'t writeable and enableOfflineQueue options is false');
    });
    const lockout = new UnknownLoginLockout(broken);

    await expect(lockout.registerAttempt('ghost.user')).resolves.toBeUndefined();
    broken.disconnect();
  });
});
