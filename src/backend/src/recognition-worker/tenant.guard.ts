export interface TenantCheck {
  jobId: string;
  /** The venue that owns the job row. */
  venueId: string;
  /** The venue named in the queue message. */
  messageVenueId: string;
  imageKey: string;
}

/** Makes sure a job only ever reads its own venue's photo. Runs before any storage access. */
export class TenantGuard {
  isOwn(check: TenantCheck): boolean {
    if (check.messageVenueId !== check.venueId) return false;
    return check.imageKey === `venues/${check.venueId}/jobs/${check.jobId}.jpg`;
  }
}
