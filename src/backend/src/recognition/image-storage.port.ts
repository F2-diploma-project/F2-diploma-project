const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ImageStoragePort {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** The stored bytes, or null when there is no such file. */
  get(key: string): Promise<Buffer | null>;
  /** Removes the file; quietly does nothing when it is already gone. */
  delete(key: string): Promise<void>;
  /** Creates the bucket and its expiry rule if they are missing; safe to run repeatedly. */
  ensureBucket(): Promise<void>;
}

/** The storage key of a job photo: built only from two UUIDs, so no user input can reach the path. */
export function imageKey(venueId: string, jobId: string): string {
  if (!UUID_PATTERN.test(venueId) || !UUID_PATTERN.test(jobId)) {
    throw new Error('Image key parts must be UUIDs');
  }
  return `venues/${venueId.toLowerCase()}/jobs/${jobId.toLowerCase()}.jpg`;
}
