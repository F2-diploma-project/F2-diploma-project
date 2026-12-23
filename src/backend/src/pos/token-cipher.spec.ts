import { randomBytes, randomUUID } from 'node:crypto';
import { CURRENT_TOKEN_KEY_ID, TokenCipher, TokenKeyMismatchError } from './token-cipher';

const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c';

describe('TokenCipher (AES-256-GCM, AAD = venue id)', () => {
  const cipher = new TokenCipher(randomBytes(32));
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

    expect(() => new TokenCipher(randomBytes(32)).decrypt(encrypted, venueId, CURRENT_TOKEN_KEY_ID)).toThrow();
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
    expect(() => new TokenCipher(randomBytes(16))).toThrow();
  });
});
