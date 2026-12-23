import sharp from 'sharp';

const MAX_SIDE = 1024;
const MAX_INPUT_PIXELS = 40_000_000;

/** Re-encodes a photo for Vision: upright, at most 1024 px on the longer side, JPEG, no EXIF/GPS. */
export class ImageSanitizer {
  /** The cleaned JPEG, or null when the file is not a readable photo or is too large. */
  async sanitize(input: Buffer): Promise<Buffer | null> {
    try {
      return await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
        .rotate()
        .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
        .jpeg()
        .toBuffer();
    } catch {
      return null;
    }
  }
}
