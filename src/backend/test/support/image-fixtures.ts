import sharp from 'sharp';

/** Photo fixtures made on the fly with sharp; nothing is stored in the repository. */

/** A JPEG with EXIF (camera, GPS) and an orientation tag. */
export async function jpegWithExif(width = 2000, height = 1500, orientation?: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#c08040' } })
    .jpeg()
    .withMetadata(orientation ? { orientation } : {})
    .withExif({
      IFD0: { Make: 'TestCam' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '50/1 27/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '30/1 31/1 0/1' },
    })
    .toBuffer();
}

export async function plainPng(width = 400, height = 300): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#4080c0' } }).png().toBuffer();
}

/** A tiny PNG that claims 8000x5001 pixels (above the 40 million pixel limit). */
export async function hugePng(): Promise<Buffer> {
  return sharp({ create: { width: 8000, height: 5001, channels: 3, background: '#000000' } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** A JPEG cut in half: the header is fine, the data is not. */
export async function truncatedJpeg(): Promise<Buffer> {
  const noise = Buffer.alloc(600 * 600 * 3);
  for (let i = 0; i < noise.length; i += 1) noise[i] = (i * 2654435761) >>> 24;
  const full = await sharp(noise, { raw: { width: 600, height: 600, channels: 3 } }).jpeg().toBuffer();
  return full.subarray(0, Math.floor(full.length / 2));
}
