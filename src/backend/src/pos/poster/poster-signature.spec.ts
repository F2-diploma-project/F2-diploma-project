import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyPosterSignature } from './poster-signature';

const SECRET = 'app-secret-123';

function sign(fields: { account: string; object: string; object_id: string; action: string; data?: string; time: string }, secret = SECRET): string {
  const parts = [fields.account, fields.object, fields.object_id, fields.action, ...(fields.data === undefined ? [] : [fields.data]), fields.time, secret];
  return createHash('md5').update(parts.join(';')).digest('hex');
}

const base = { account: 'cafe-zhyto', object: 'stock', object_id: '5001', action: 'changed', time: '1766400000' };
const data = '{"type":"1","element_id":"5001","storage_id":"1","value_relative":-4,"value_absolute":6}';

describe('verifyPosterSignature (TC-7.1)', () => {
  it('accepts a valid signature with data', () => {
    expect(verifyPosterSignature({ ...base, data, verify: sign({ ...base, data }) }, SECRET)).toBe(true);
  });

  it('accepts a valid signature without data (the data field is left out of the string)', () => {
    expect(verifyPosterSignature({ ...base, verify: sign(base) }, SECRET)).toBe(true);
  });

  it('rejects a wrong secret', () => {
    expect(verifyPosterSignature({ ...base, data, verify: sign({ ...base, data }, 'other') }, SECRET)).toBe(false);
  });

  it('rejects tampered data, even by one character or whitespace', () => {
    const verify = sign({ ...base, data });
    expect(verifyPosterSignature({ ...base, data: data.replace('"value_absolute":6', '"value_absolute":9'), verify }, SECRET)).toBe(false);
    expect(verifyPosterSignature({ ...base, data: `${data} `, verify }, SECRET)).toBe(false);
  });

  it('rejects tampered account, object_id, action and time', () => {
    const verify = sign({ ...base, data });
    for (const patch of [{ account: 'other' }, { object_id: '5002' }, { action: 'added' }, { time: '1766400001' }]) {
      expect(verifyPosterSignature({ ...base, data, ...patch, verify }, SECRET)).toBe(false);
    }
  });

  it('rejects data added to a signature made without it', () => {
    expect(verifyPosterSignature({ ...base, data, verify: sign(base) }, SECRET)).toBe(false);
  });

  it('rejects an empty, non-hex or wrong-length verify without throwing', () => {
    for (const verify of ['', 'zz', 'abc', sign(base).slice(0, 31), `${sign(base)}00`]) {
      expect(verifyPosterSignature({ ...base, verify }, SECRET)).toBe(false);
    }
  });

  it('compares case-insensitively on hex but in constant time (uses timingSafeEqual, no string ===)', () => {
    expect(verifyPosterSignature({ ...base, verify: sign(base).toUpperCase() }, SECRET)).toBe(true);
    const source = readFileSync(join(__dirname, 'poster-signature.ts'), 'utf8');
    expect(source).toContain('timingSafeEqual');
  });
});
