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

  describe('WebP, only where the caller allows it (surprise photos, PRD 4.13.8)', () => {
    const SURPRISE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

    it('detects a WebP by RIFF…WEBP with a size that fits the file (TC-4.3)', async () => {
      const webp = await sharp(base).webp().toBuffer();
      expect(detectImageType(webp, SURPRISE_TYPES)).toBe('image/webp');
    });

    it('is not allowed by default, so recognition and venue photos stay JPEG and PNG (TC-4.21)', async () => {
      const webp = await sharp(base).webp().toBuffer();
      expect(detectImageType(webp)).toBeNull();
      const jpeg = await sharp(base).jpeg().toBuffer();
      expect(detectImageType(jpeg, ['image/png'])).toBeNull();
    });

    it('refuses a RIFF WAVE, a cut-off WebP and a bare header (TC-4.6)', async () => {
      const webp = await sharp(base).webp().toBuffer();
      const wave = Buffer.from(webp);
      wave.write('WAVE', 8, 'latin1');
      expect(detectImageType(wave, SURPRISE_TYPES)).toBeNull();
      expect(detectImageType(webp.subarray(0, webp.length - 10), SURPRISE_TYPES)).toBeNull();
      expect(detectImageType(Buffer.from('RIFF\x04\x00\x00\x00WEBP', 'latin1'), SURPRISE_TYPES)).toBeNull();
    });
  });
});
