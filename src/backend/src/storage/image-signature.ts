export type ImageMimeType = 'image/jpeg' | 'image/png';

const JPEG_START = [0xff, 0xd8, 0xff];
const JPEG_END = [0xff, 0xd9];
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The last PNG chunk: length 0, type IEND, fixed CRC. */
const PNG_END = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
/** Some cameras and uploaders pad the file with zeros after the end marker. */
const MAX_TRAILING_PADDING = 16;

function matchesAt(bytes: Buffer, signature: number[], offset: number): boolean {
  return offset >= 0 && offset + signature.length <= bytes.length && signature.every((byte, i) => bytes[offset + i] === byte);
}

function endsWithMarker(bytes: Buffer, marker: number[], startLength: number): boolean {
  const lowest = Math.max(startLength, bytes.length - marker.length - MAX_TRAILING_PADDING);
  for (let offset = bytes.length - marker.length; offset >= lowest; offset -= 1) {
    if (matchesAt(bytes, marker, offset)) {
      return bytes.subarray(offset + marker.length).every((byte) => byte === 0);
    }
  }
  return false;
}

/**
 * The type of a photo by its bytes, never by the client's Content-Type: a JPEG must start with FFD8FF and end
 * with FFD9, a PNG must start with the 8-byte signature and end with the IEND chunk. Null for anything else,
 * including a file cut short.
 */
export function detectImageType(bytes: Buffer): ImageMimeType | null {
  if (matchesAt(bytes, JPEG_START, 0) && endsWithMarker(bytes, JPEG_END, JPEG_START.length)) return 'image/jpeg';
  if (matchesAt(bytes, PNG_START, 0) && endsWithMarker(bytes, PNG_END, PNG_START.length)) return 'image/png';
  return null;
}
