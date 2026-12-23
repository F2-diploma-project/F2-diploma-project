export type ImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

/** What recognition and venue photos take; WebP is only for surprise lot photos (PRD 4.13.8). */
export const JPEG_OR_PNG: readonly ImageMimeType[] = ['image/jpeg', 'image/png'];

const JPEG_START = [0xff, 0xd8, 0xff];
const JPEG_END = [0xff, 0xd9];
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The last PNG chunk: length 0, type IEND, fixed CRC. */
const PNG_END = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
/** RIFF header (12 bytes) plus at least one chunk header (8 bytes). */
const WEBP_MIN_LENGTH = 20;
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

/** A WebP is a RIFF file of form WEBP whose declared size fits inside the bytes we got (so it was not cut off). */
function isWebp(bytes: Buffer): boolean {
  if (bytes.length < WEBP_MIN_LENGTH || !matchesAt(bytes, RIFF, 0) || !matchesAt(bytes, WEBP, 8)) return false;
  const declared = bytes.readUInt32LE(4) + 8;
  return declared >= WEBP_MIN_LENGTH && declared <= bytes.length;
}

/**
 * The type of a photo by its bytes, never by the client's Content-Type: a JPEG must start with FFD8FF and end
 * with FFD9, a PNG must start with the 8-byte signature and end with the IEND chunk, a WebP is checked as above.
 * Null for anything else, including a file cut short or a type the caller does not allow.
 */
export function detectImageType(bytes: Buffer, allowed: readonly ImageMimeType[] = JPEG_OR_PNG): ImageMimeType | null {
  let type: ImageMimeType | null = null;
  if (matchesAt(bytes, JPEG_START, 0) && endsWithMarker(bytes, JPEG_END, JPEG_START.length)) type = 'image/jpeg';
  else if (matchesAt(bytes, PNG_START, 0) && endsWithMarker(bytes, PNG_END, PNG_START.length)) type = 'image/png';
  else if (isWebp(bytes)) type = 'image/webp';
  return type !== null && allowed.includes(type) ? type : null;
}
