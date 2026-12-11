import { detectImageType } from './image-signature';

export type { ImageMimeType } from './image-signature';

/** Kept for the Worker, which re-reads photos that the API already checked. */
export const sniffImageType = detectImageType;
