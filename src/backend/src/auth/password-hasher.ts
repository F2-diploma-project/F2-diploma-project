import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

/** Argon2id parameters of SRS-NFR-SEC-02: m = 19 MiB, t = 2, p = 1; argon2 adds a random 16-byte salt. */
export const ARGON2_PARAMS = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1,
} as const;

/** At most 4 hashes at once keep peak hashing memory of the API process near 76 MiB. */
export const MAX_CONCURRENT_HASHES = 4;

/** Limits how many async tasks run at the same time; the rest wait in a queue. */
export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly capacity: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.capacity) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}

@Injectable()
export class PasswordHasher {
  private readonly semaphore = new Semaphore(MAX_CONCURRENT_HASHES);
  private dummyHash: Promise<string> | undefined;

  hash(password: string): Promise<string> {
    return this.semaphore.run(() => argon2.hash(password, ARGON2_PARAMS));
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await this.semaphore.run(() => argon2.verify(hash, password));
    } catch {
      return false;
    }
  }

  /**
   * Spends the same time as a real check when the login is unknown,
   * so response timing does not reveal whether an account exists.
   */
  async verifyAgainstDummy(password: string): Promise<void> {
    this.dummyHash ??= this.hash('dummy-password-for-timing');
    await this.verify(await this.dummyHash, password);
  }

  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, ARGON2_PARAMS);
  }
}
