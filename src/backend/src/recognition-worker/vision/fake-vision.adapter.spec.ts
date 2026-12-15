import { FakeVisionAdapter } from './fake-vision.adapter';
import { VISION_PORT } from './vision.port';

const input = (jobId: string, bytes = [1, 2, 3]) => ({
  image: Buffer.from(bytes),
  mimeType: 'image/jpeg',
  menuNames: ['Круасан', 'Кава'],
  jobId,
});

describe('FakeVisionAdapter', () => {
  it('exposes a Symbol injection token', () => {
    expect(typeof VISION_PORT).toBe('symbol');
  });

  it('returns scripted replies by call number', async () => {
    const fake = new FakeVisionAdapter([
      { raw: { items: ['a'] }, usage: { promptTokens: 10, candidatesTokens: 5 } },
      { raw: { items: ['b'] } },
    ]);

    await expect(fake.recognize(input('j1'))).resolves.toEqual({
      raw: { items: ['a'] },
      usage: { promptTokens: 10, candidatesTokens: 5 },
    });
    await expect(fake.recognize(input('j2'))).resolves.toEqual({ raw: { items: ['b'] } });
  });

  it('throws the scripted error for that call only', async () => {
    const boom = new Error('vision down');
    const fake = new FakeVisionAdapter([{ error: boom }, { raw: 'ok' }]);

    await expect(fake.recognize(input('j1'))).rejects.toBe(boom);
    await expect(fake.recognize(input('j1'))).resolves.toEqual({ raw: 'ok' });
  });

  it('delays a scripted reply', async () => {
    const fake = new FakeVisionAdapter([{ raw: 'slow', delayMs: 60 }]);
    const started = Date.now();

    await expect(fake.recognize(input('j1'))).resolves.toEqual({ raw: 'slow' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });

  it('throws when the script is exhausted', async () => {
    const fake = new FakeVisionAdapter([]);

    await expect(fake.recognize(input('j1'))).rejects.toThrow(/no scripted response/i);
  });

  it('records received bytes and arguments, including failed calls', async () => {
    const fake = new FakeVisionAdapter([{ error: new Error('x') }, { raw: 1 }]);

    await fake.recognize(input('j1', [9, 8])).catch(() => undefined);
    await fake.recognize(input('j2', [7]));

    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.image.equals(Buffer.from([9, 8]))).toBe(true);
    expect(fake.calls[0]).toMatchObject({
      mimeType: 'image/jpeg',
      menuNames: ['Круасан', 'Кава'],
      jobId: 'j1',
    });
    expect(fake.calls[1]?.jobId).toBe('j2');
  });

  it('keeps recorded bytes independent of later mutation of the input buffer', async () => {
    const fake = new FakeVisionAdapter([{ raw: 1 }]);
    const args = input('j1', [1, 2]);

    await fake.recognize(args);
    args.image[0] = 99;

    expect(fake.calls[0]?.image[0]).toBe(1);
  });
});
