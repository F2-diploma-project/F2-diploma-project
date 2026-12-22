import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** The stored form of a POS token (columns token_ciphertext, token_nonce, token_tag of pos_connections). */
export interface EncryptedToken {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
}

/** The id of the key in use (pos_connections.token_key_id); a later key rotation adds new ids. */
export const CURRENT_TOKEN_KEY_ID = 1;

/**
 * AES-256-GCM for POS tokens (NFR-POS-03): a random 12-byte nonce per encryption, a 16-byte tag, and the venue id
 * as additional authenticated data, so a ciphertext copied to another venue does not decrypt.
 * Errors never carry the token.
 */
export class TokenCipher {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== KEY_BYTES) throw new Error(`POS token key must be ${String(KEY_BYTES)} bytes`);
    this.key = Buffer.from(key);
  }

  /** From POS_TOKEN_ENCRYPTION_KEY (base64, validated by the environment check). */
  static fromBase64(key: string): TokenCipher {
    return new TokenCipher(Buffer.from(key, 'base64'));
  }

  encrypt(token: string, venueId: string): EncryptedToken {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(venueId, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return { ciphertext, nonce, tag: cipher.getAuthTag() };
  }

  decrypt(encrypted: EncryptedToken, venueId: string): string {
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, encrypted.nonce, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(venueId, 'utf8'));
      decipher.setAuthTag(encrypted.tag);
      return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw new Error('POS token could not be decrypted');
    }
  }
}
