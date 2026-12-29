import sharp from 'sharp';
import { hugePng, jpegWithExif, plainPng, truncatedJpeg } from '../../test/support/image-fixtures';
import { ImageSanitizer } from './image-sanitizer';

describe('ImageSanitizer', () => {
  const sanitizer = new ImageSanitizer();

  it('shrinks the longer side to 1024, keeps 4:3, outputs jpeg without exif', async () => {
    const out = await sanitizer.sanitize(await jpegWithExif(2000, 1500));
    expect(out).not.toBeNull();
    const meta = await sharp(out as Buffer).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(1024);
    expect(meta.height).toBe(768);
    expect(meta.exif).toBeUndefined();
  });

  it('does not enlarge an 800x600 photo', async () => {
    const meta = await sharp((await sanitizer.sanitize(await jpegWithExif(800, 600))) as Buffer).metadata();
    expect([meta.width, meta.height]).toEqual([800, 600]);
  });

  it('keeps a tiny 48x48 photo readable and does not enlarge it', async () => {
    const meta = await sharp((await sanitizer.sanitize(await jpegWithExif(48, 48))) as Buffer).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([48, 48, 'jpeg']);
  });

  it('returns null for an empty file', async () => {
    expect(await sanitizer.sanitize(Buffer.alloc(0))).toBeNull();
  });

  it('turns a PNG into jpeg', async () => {
    const meta = await sharp((await sanitizer.sanitize(await plainPng())) as Buffer).metadata();
    expect(meta.format).toBe('jpeg');
  });

  it('applies the orientation tag before stripping it', async () => {
    const meta = await sharp((await sanitizer.sanitize(await jpegWithExif(800, 600, 6))) as Buffer).metadata();
    expect([meta.width, meta.height]).toEqual([600, 800]);
    expect(meta.exif).toBeUndefined();
  });

  it('returns null for 8000x5001 (over the pixel limit)', async () => {
    expect(await sanitizer.sanitize(await hugePng())).toBeNull();
  });

  it('returns null for a truncated file and for garbage', async () => {
    expect(await sanitizer.sanitize(await truncatedJpeg())).toBeNull();
    expect(await sanitizer.sanitize(Buffer.from('not an image'))).toBeNull();
  });
});
