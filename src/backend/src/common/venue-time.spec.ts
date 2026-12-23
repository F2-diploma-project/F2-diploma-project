import { localParts, wallClockToInstant } from './venue-time';

describe('localParts', () => {
  it('reads the venue wall clock, not UTC (22:30Z = 00:30 Kyiv next day)', () => {
    expect(localParts(new Date('2026-12-10T22:30:00Z'), 'Europe/Kyiv')).toEqual({ year: 2026, month: 12, day: 11, hour: 0 });
  });

  it('differs per zone', () => {
    expect(localParts(new Date('2026-12-10T22:30:00Z'), 'America/New_York')).toEqual({ year: 2026, month: 12, day: 10, hour: 17 });
  });

  it('respects summer time (UTC+3)', () => {
    expect(localParts(new Date('2026-07-10T10:00:00+03:00'), 'Europe/Kyiv')).toEqual({ year: 2026, month: 7, day: 10, hour: 10 });
  });

  it('midnight is hour 0, not 24', () => {
    expect(localParts(new Date('2026-12-10T00:05:00+02:00'), 'Europe/Kyiv').hour).toBe(0);
  });
});

describe('wallClockToInstant', () => {
  it('21:00 Kyiv in winter is 19:00Z', () => {
    expect(wallClockToInstant('Europe/Kyiv', 2026, 12, 10, 21)).toEqual(new Date('2026-12-10T21:00:00+02:00'));
  });

  it('21:00 Kyiv in summer is 18:00Z', () => {
    expect(wallClockToInstant('Europe/Kyiv', 2026, 7, 10, 21)).toEqual(new Date('2026-07-10T21:00:00+03:00'));
  });

  it('21:00 New York in winter', () => {
    expect(wallClockToInstant('America/New_York', 2026, 12, 10, 21)).toEqual(new Date('2026-12-10T21:00:00-05:00'));
  });

  it('round-trips through localParts', () => {
    const instant = wallClockToInstant('Europe/Kyiv', 2026, 12, 11, 7);
    expect(localParts(instant, 'Europe/Kyiv')).toEqual({ year: 2026, month: 12, day: 11, hour: 7 });
  });
});
