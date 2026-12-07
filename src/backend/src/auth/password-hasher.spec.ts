import { ARGON2_PARAMS, MAX_CONCURRENT_HASHES, PasswordHasher, Semaphore } from './password-hasher';

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher();

  it('uses Argon2id with at least m = 19 MiB, t = 2, p = 1 (SRS-NFR-SEC-02)', () => {
    expect(ARGON2_PARAMS.memoryCost).toBeGreaterThanOrEqual(19 * 1024);
    expect(ARGON2_PARAMS.timeCost).toBeGreaterThanOrEqual(2);
    expect(ARGON2_PARAMS.parallelism).toBeGreaterThanOrEqual(1);
  });

  it('produces a PHC string with the configured parameters and a 16-byte salt', async () => {
    const hash = await hasher.hash('correct-horse-battery');

    const [, algorithm, version, params, salt] = hash.split('$');
    expect([algorithm, version, params]).toEqual(['argon2id', 'v=19', 'm=19456,t=2,p=1']);
    expect(Buffer.from(salt ?? '', 'base64').length).toBe(16);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hasher.hash('correct-horse-battery');

    await expect(hasher.verify(hash, 'correct-horse-battery')).resolves.toBe(true);
    await expect(hasher.verify(hash, 'wrong-horse-battery')).resolves.toBe(false);
  });

  it('returns false instead of throwing for a malformed stored hash', async () => {
    await expect(hasher.verify('not-a-hash', 'correct-horse-battery')).resolves.toBe(false);
  });

  it('asks for a rehash when the stored parameters are weaker than the current ones', async () => {
    const weak = '$argon2id$v=19$m=4096,t=1,p=1$c29tZXNhbHRzb21lc2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';
    const current = await hasher.hash('correct-horse-battery');

    expect(hasher.needsRehash(weak)).toBe(true);
    expect(hasher.needsRehash(current)).toBe(false);
  });

  it('limits Argon2id to 4 concurrent computations', () => {
    expect(MAX_CONCURRENT_HASHES).toBe(4);
  });
});

describe('Semaphore', () => {
  it('runs no more tasks at the same time than its capacity and runs all of them', async () => {
    const semaphore = new Semaphore(4);
    let running = 0;
    let peak = 0;
    const task = async (): Promise<number> => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return 1;
    };

    const results = await Promise.all(Array.from({ length: 10 }, () => semaphore.run(task)));

    expect(peak).toBe(4);
    expect(results).toHaveLength(10);
  });

  it('releases its slot when a task fails', async () => {
    const semaphore = new Semaphore(1);

    await expect(semaphore.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(semaphore.run(() => Promise.resolve('next'))).resolves.toBe('next');
  });
});
