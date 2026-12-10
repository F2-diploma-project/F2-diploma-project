import { createHash, createHmac, randomInt } from 'node:crypto';

/** 32 characters without the look-alikes 0/O and 1/I, so a code read off a phone screen is typed correctly. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const BITS_PER_CHAR = 5;

export interface OrderSecrets {
  /** Content of the QR code: base64url of 256 bits (43 characters). Never stored. */
  token: string;
  /** Short code under the QR code for manual entry, `XXX-XXX`; the stored code wins if this one was taken. */
  code: string;
}

/**
 * W := HMAC-SHA256(K_qr, order_id); the token is W in base64url and the code is formatted from W
 * (design doc, section 2.3.3.3). Both can be rebuilt from the order id, so only SHA-256 of the token is stored.
 */
export function deriveOrderSecrets(secret: string, orderId: string): OrderSecrets {
  const mac = createHmac('sha256', secret).update(orderId, 'utf8').digest();
  let bits = mac.readUInt32BE(mac.length - 4);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET.charAt(bits % CODE_ALPHABET.length);
    bits = Math.floor(bits / 2 ** BITS_PER_CHAR);
  }
  return { token: mac.toString('base64url'), code: formatCode(code) };
}

/** A random code for an order whose derived code is already taken in its venue. */
export function randomConfirmationCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length));
  return formatCode(code);
}

function formatCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/** Only SHA-256 of the QR token is kept in `qr_tokens`; lookup is by hash, like the API keys. */
export function hashQrToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
