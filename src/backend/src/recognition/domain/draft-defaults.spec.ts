import { pickupWindow } from './draft-defaults';

describe('pickupWindow', () => {
  const kyiv = 'Europe/Kyiv';
  // 2026-12-10, Kyiv is UTC+2
  const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00+02:00`);

  it('starts at the photo moment', () => {
    const photo = at('10:00');
    expect(pickupWindow(photo, kyiv).startsAt).toEqual(photo);
  });

  it('before 19:00 ends today at 21:00 venue time', () => {
    expect(pickupWindow(at('18:59'), kyiv).endsAt).toEqual(at('21:00'));
    expect(pickupWindow(at('00:05'), kyiv).endsAt).toEqual(at('21:00'));
  });

  it('from 19:00 ends 2 hours after the photo', () => {
    expect(pickupWindow(at('19:00'), kyiv).endsAt).toEqual(at('21:00'));
    expect(pickupWindow(at('19:01'), kyiv).endsAt).toEqual(at('21:01'));
  });

  it('23:30 ends 01:30 next day', () => {
    expect(pickupWindow(at('23:30'), kyiv).endsAt).toEqual(new Date('2026-12-11T01:30:00+02:00'));
  });

  it('uses the venue day, not the UTC day (22:30Z = 00:30 Kyiv next day)', () => {
    const photo = new Date('2026-12-10T22:30:00Z');
    expect(pickupWindow(photo, kyiv).endsAt).toEqual(new Date('2026-12-11T21:00:00+02:00'));
    const ny = pickupWindow(photo, 'America/New_York').endsAt;
    expect(ny).toEqual(new Date('2026-12-10T21:00:00-05:00'));
    expect(ny).not.toEqual(pickupWindow(photo, kyiv).endsAt);
  });

  it('respects summer time (UTC+3)', () => {
    const photo = new Date('2026-07-10T10:00:00+03:00');
    expect(pickupWindow(photo, kyiv).endsAt).toEqual(new Date('2026-07-10T21:00:00+03:00'));
  });
});
