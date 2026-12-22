import sharp from 'sharp';
import { detectImageType } from './image-signature';

describe('detectImageType', () => {
  const base = { create: { width: 4, height: 4, channels: 3 as const, background: '#c08040' } };

  it('accepts a whole JPEG and a whole PNG', async () => {
    expect(detectImageType(await sharp(base).jpeg().toBuffer())).toBe('image/jpeg');
    expect(detectImageType(await sharp(base).png().toBuffer())).toBe('image/png');
  });

  it('refuses a JPEG cut before its end marker', async () => {
    const jpeg = await sharp(base).jpeg().toBuffer();
    expect(detectImageType(jpeg.subarray(0, jpeg.length - 2))).toBeNull();
    expect(detectImageType(jpeg.subarray(0, 20))).toBeNull();
  });

  it('refuses a PNG cut before IEND', async () => {
    const png = await sharp(base).png().toBuffer();
    expect(detectImageType(png.subarray(0, png.length - 8))).toBeNull();
  });

  it('refuses text, GIF, empty and signature-only input', () => {
    expect(detectImageType(Buffer.from('just some text'))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it('allows trailing padding bytes after the JPEG end marker', async () => {
    const jpeg = await sharp(base).jpeg().toBuffer();
    expect(detectImageType(Buffer.concat([jpeg, Buffer.alloc(3)]))).toBe('image/jpeg');
  });
});
