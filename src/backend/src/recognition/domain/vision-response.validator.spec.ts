import { VisionResponseValidator } from './vision-response.validator';

const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
const item = (over: Record<string, unknown> = {}) => ({
  name: 'Борщ',
  quantity: 2,
  confidence: 0.9,
  box,
  ...over,
});

describe('VisionResponseValidator', () => {
  const v = new VisionResponseValidator();

  it('accepts a valid array and null box', () => {
    const res = v.validate([item(), item({ box: null })]);
    expect(res).toEqual({ ok: true, items: [item(), item({ box: null })] });
  });

  it('accepts a JSON string with a valid array', () => {
    expect(v.validate(JSON.stringify([item()]))).toEqual({ ok: true, items: [item()] });
  });

  it('accepts 50 items and rejects 51', () => {
    expect(v.validate(Array.from({ length: 50 }, () => item())).ok).toBe(true);
    expect(v.validate(Array.from({ length: 51 }, () => item()))).toEqual({
      ok: false,
      code: 'SCHEMA_INVALID',
    });
  });

  it('empty array -> EMPTY_RESULT', () => {
    expect(v.validate([])).toEqual({ ok: false, code: 'EMPTY_RESULT' });
  });

  it.each([
    ['quantity 0', item({ quantity: 0 })],
    ['quantity 1.5', item({ quantity: 1.5 })],
    ['quantity string', item({ quantity: '2' })],
    ['confidence 1.1', item({ confidence: 1.1 })],
    ['confidence -0.1', item({ confidence: -0.1 })],
    ['confidence NaN', item({ confidence: NaN })],
    ['name number', item({ name: 5 })],
    ['name empty', item({ name: '' })],
    ['name 201 chars', item({ name: 'a'.repeat(201) })],
    ['box missing', (() => { const i = item(); delete (i as { box?: unknown }).box; return i; })()],
    ['box width 0', item({ box: { ...box, width: 0 } })],
    ['box x 1.2', item({ box: { ...box, x: 1.2 } })],
    ['box missing field', item({ box: { x: 0.1, y: 0.1, width: 0.2 } })],
    ['box extra field', item({ box: { ...box, z: 1 } })],
    ['item not object', 'Борщ'],
    ['item null', null],
  ])('rejects %s', (_label, bad) => {
    expect(v.validate([bad])).toEqual({ ok: false, code: 'SCHEMA_INVALID' });
  });

  it('accepts name of 1 and 200 chars', () => {
    expect(v.validate([item({ name: 'a' }), item({ name: 'a'.repeat(200) })]).ok).toBe(true);
  });

  it.each([
    ['not JSON', 'not json {'],
    ['object', { items: [] }],
    ['null', null],
    ['undefined', undefined],
    ['number', 5],
  ])('rejects %s', (_label, bad) => {
    expect(v.validate(bad)).toEqual({ ok: false, code: 'SCHEMA_INVALID' });
  });
});
