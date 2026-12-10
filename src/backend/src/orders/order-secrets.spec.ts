import { deriveOrderSecrets, hashQrToken } from './order-secrets';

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
