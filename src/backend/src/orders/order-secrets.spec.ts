import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deriveOrderSecrets, hashQrToken, offlineCheck } from './order-secrets';

const SECRET = 'k'.repeat(32);
const ORDER_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('deriveOrderSecrets', () => {
  it('derives a 256-bit base64url token and a XXX-XXX confirmation code', () => {
    const { token, code } = deriveOrderSecrets(SECRET, ORDER_ID);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
  });

  it('gives the same values for the same order, so the QR code can be rebuilt without storing the token', () => {
    expect(deriveOrderSecrets(SECRET, ORDER_ID)).toEqual(deriveOrderSecrets(SECRET, ORDER_ID));
  });

  it('depends on the server key and on the order', () => {
    const base = deriveOrderSecrets(SECRET, ORDER_ID);

    expect(deriveOrderSecrets('x'.repeat(32), ORDER_ID).token).not.toBe(base.token);
    expect(deriveOrderSecrets(SECRET, '3f2b8c1e-9a4d-4e7b-b1c2-5d6e7f8a9b0c').token).not.toBe(base.token);
  });

  it('avoids look-alike characters in the code', () => {
    for (let i = 0; i < 200; i += 1) {
      const { code } = deriveOrderSecrets(SECRET, `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
      expect(code).not.toMatch(/[01IO]/);
    }
  });
});

describe('hashQrToken', () => {
  it('is SHA-256 of the token', () => {
    expect(hashQrToken('abc').toString('hex')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('offlineCheck (PRD 8, NFR-8.1)', () => {
  const vector = JSON.parse(readFileSync(join(__dirname, '..', '..', 'test', 'fixtures', 'offline-check-vector.json'), 'utf8')) as {
    order_id: string;
    confirmation_code: string;
    qr_token: string;
    qr_token_sha256_hex: string;
    expected: { code: string; qr: string };
  };

  it('matches the independently computed fixture', () => {
    expect(hashQrToken(vector.qr_token).toString('hex')).toBe(vector.qr_token_sha256_hex);
    expect(offlineCheck(vector.order_id, vector.confirmation_code, hashQrToken(vector.qr_token))).toEqual(vector.expected);
  });

  it('is 5 lowercase hex characters, ignores the dash of the code, and differs between orders', () => {
    const tokenHash = hashQrToken(vector.qr_token);
    const check = offlineCheck(vector.order_id, 'ABC234', tokenHash);
    expect(check.code).toBe(vector.expected.code);
    expect(check.code).toMatch(/^[0-9a-f]{5}$/);
    expect(offlineCheck('00000000-0000-4000-8000-000000000002', vector.confirmation_code, tokenHash)).not.toEqual(vector.expected);
  });
});
