import { randomBytes, randomUUID } from 'node:crypto';
import { CURRENT_TOKEN_KEY_ID, SecretCipher, TokenKeyMismatchError } from './secret-cipher';

const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c';

describe('SecretCipher (AES-256-GCM, AAD = venue id)', () => {
  const cipher = new SecretCipher(randomBytes(32));
  const venueId = randomUUID();

  it('decrypts what it encrypted (TC-1.14)', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);

    expect(cipher.decrypt(encrypted, venueId, CURRENT_TOKEN_KEY_ID)).toBe(TOKEN);
  });

  it('uses a 12-byte nonce and a 16-byte tag, and keeps the plaintext out of the ciphertext', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);

    expect(encrypted.nonce).toHaveLength(12);
    expect(encrypted.tag).toHaveLength(16);
    expect(encrypted.ciphertext.length).toBeGreaterThan(0);
    expect(encrypted.ciphertext.includes(Buffer.from(TOKEN))).toBe(false);
  });

  it('gives a different nonce and ciphertext every time for the same token', () => {
    const first = cipher.encrypt(TOKEN, venueId);
    const second = cipher.encrypt(TOKEN, venueId);

    expect(first.nonce.equals(second.nonce)).toBe(false);
    expect(first.ciphertext.equals(second.ciphertext)).toBe(false);
  });

  it('does not decrypt for another venue id (AAD mismatch, TC-1.15)', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);

    expect(() => cipher.decrypt(encrypted, randomUUID(), CURRENT_TOKEN_KEY_ID)).toThrow();
  });

  it('does not decrypt with another key', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);

    expect(() => new SecretCipher(randomBytes(32)).decrypt(encrypted, venueId, CURRENT_TOKEN_KEY_ID)).toThrow();
  });

  it('rejects a tampered ciphertext without leaking the plaintext', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);
    const tampered = Buffer.from(encrypted.ciphertext);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;

    let message = '';
    try {
      cipher.decrypt({ ...encrypted, ciphertext: tampered }, venueId, CURRENT_TOKEN_KEY_ID);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).not.toBe('');
    expect(message).not.toContain(TOKEN);
  });

  it('rejects a tampered tag', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);
    const tag = Buffer.from(encrypted.tag);
    tag[0] = (tag[0] ?? 0) ^ 0xff;

    expect(() => cipher.decrypt({ ...encrypted, tag }, venueId, CURRENT_TOKEN_KEY_ID)).toThrow();
  });

  it('fails closed when the stored key id is not the key in use (no guessing with the current key)', () => {
    const encrypted = cipher.encrypt(TOKEN, venueId);

    let caught: unknown;
    try {
      cipher.decrypt(encrypted, venueId, CURRENT_TOKEN_KEY_ID + 1);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(TokenKeyMismatchError);
    expect((caught as TokenKeyMismatchError).code).toBe('token_key_mismatch');
    expect((caught as Error).message).not.toContain(TOKEN);
  });

  it('rejects a key that is not 32 bytes', () => {
    expect(() => new SecretCipher(randomBytes(16))).toThrow();
  });

  it('still decrypts a POS token stored by the old pos/token-cipher (same AAD: the venue id only)', () => {
    // Made once by the TokenCipher of commit 2760240 with a key of 32 bytes of 7.
    const stored = {
      ciphertext: Buffer.from('xMaL1R4uKFHVi/o98jwAdnSi7MrgocB27fGoVVCIgWW9O7ylahuSEjs=', 'base64'),
      nonce: Buffer.from('5/rSbi1qFXubj936', 'base64'),
      tag: Buffer.from('EPl7gkiaEaRfkWQQlpk7lw==', 'base64'),
    };

    expect(new SecretCipher(Buffer.alloc(32, 7)).decrypt(stored, '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e', 1)).toBe(TOKEN);
  });

  it('binds a fiscal secret to its venue and field: a license key ciphertext does not decrypt as the PIN', () => {
    const encrypted = cipher.encrypt('license-key-value', `${venueId}:license_key`);

    expect(cipher.decrypt(encrypted, `${venueId}:license_key`, CURRENT_TOKEN_KEY_ID)).toBe('license-key-value');
    expect(() => cipher.decrypt(encrypted, `${venueId}:pin`, CURRENT_TOKEN_KEY_ID)).toThrow('Secret could not be decrypted');
  });
});
