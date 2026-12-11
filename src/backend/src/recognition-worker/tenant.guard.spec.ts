import { TenantGuard } from './tenant.guard';

const V = '0190aaaa-0000-7000-8000-000000000001';
const J = '0190bbbb-0000-7000-8000-000000000002';
const OTHER = '0190cccc-0000-7000-8000-000000000003';

describe('TenantGuard', () => {
  const guard = new TenantGuard();
  const key = `venues/${V}/jobs/${J}.jpg`;

  it('accepts a matching venue and key', () => {
    expect(guard.isOwn({ jobId: J, venueId: V, messageVenueId: V, imageKey: key })).toBe(true);
  });

  it('rejects a message with another venue_id', () => {
    expect(guard.isOwn({ jobId: J, venueId: V, messageVenueId: OTHER, imageKey: key })).toBe(false);
  });

  it('rejects a key under another venue', () => {
    expect(guard.isOwn({ jobId: J, venueId: V, messageVenueId: V, imageKey: `venues/${OTHER}/jobs/${J}.jpg` })).toBe(false);
  });

  it('rejects a key of another job', () => {
    expect(guard.isOwn({ jobId: J, venueId: V, messageVenueId: V, imageKey: `venues/${V}/jobs/${OTHER}.jpg` })).toBe(false);
  });

  it('rejects path tricks', () => {
    expect(guard.isOwn({ jobId: J, venueId: V, messageVenueId: V, imageKey: `venues/${V}/jobs/${J}/../../x.jpg` })).toBe(false);
    expect(guard.isOwn({ jobId: J, venueId: V, messageVenueId: V, imageKey: `x/venues/${V}/jobs/${J}.jpg` })).toBe(false);
  });
});
