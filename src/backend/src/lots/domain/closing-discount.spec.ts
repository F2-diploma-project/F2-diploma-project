import {
  activeStep,
  closingPrice,
  localMinutes,
  localTimeToUtc,
  nextPrice,
  stepIssues,
  type ClosingStep,
} from './closing-discount';

const KYIV = 'Europe/Kyiv';
const steps: ClosingStep[] = [
  { startsAt: '20:00', percent: 30 },
  { startsAt: '21:00', percent: 50 },
];
// 2026-12-28 is winter time in Kyiv (UTC+2); 2026-07-15 is summer time (UTC+3).
const winter = (hhmm: string) => new Date(`2026-12-28T${hhmm}:00+02:00`);

describe('localMinutes', () => {
  it('reads the venue wall clock in winter and summer time', () => {
    expect(localMinutes(new Date('2026-12-28T18:00:00Z'), KYIV)).toBe(20 * 60);
    expect(localMinutes(new Date('2026-07-15T17:00:00Z'), KYIV)).toBe(20 * 60);
  });
});

describe('activeStep', () => {
  it.each([
    ['19:59', null],
    ['20:00', 30],
    ['21:30', 50],
    ['00:10', null],
  ])('at %s -> %s %%', (hhmm, percent) => {
    expect(activeStep(steps, localMinutes(winter(hhmm), KYIV))?.percent ?? null).toBe(percent);
  });
});

describe('localTimeToUtc', () => {
  it('turns a venue wall-clock time of the current day into an instant (DST aware)', () => {
    expect(localTimeToUtc(winter('19:00'), KYIV, '21:00').toISOString()).toBe('2026-12-28T19:00:00.000Z');
    expect(localTimeToUtc(new Date('2026-07-15T15:00:00Z'), KYIV, '21:00').toISOString()).toBe('2026-07-15T18:00:00.000Z');
  });
});

describe('closingPrice', () => {
  it('takes the step off the menu price, half up', () => {
    expect(closingPrice({ referenceMinor: 10000, percent: 30, floorMinor: null, currentMinor: 9000 })).toBe(7000);
    expect(closingPrice({ referenceMinor: 9999, percent: 50, floorMinor: null, currentMinor: 9999 })).toBe(5000);
  });

  it('never goes below the cost floor', () => {
    expect(closingPrice({ referenceMinor: 10000, percent: 50, floorMinor: 6000, currentMinor: 9000 })).toBe(6000);
  });

  it('never raises the price', () => {
    expect(closingPrice({ referenceMinor: 10000, percent: 30, floorMinor: null, currentMinor: 5000 })).toBe(5000);
    expect(closingPrice({ referenceMinor: 10000, percent: 30, floorMinor: 8000, currentMinor: 7500 })).toBe(7500);
  });

  it('is at least 1 kopeck', () => {
    expect(closingPrice({ referenceMinor: 1, percent: 70, floorMinor: null, currentMinor: 1 })).toBe(1);
  });
});

describe('nextPrice', () => {
  const lot = { referenceMinor: 10000, currentMinor: 9000, floorMinor: null, pickupTo: winter('22:30') };

  it('gives the next lower price and when it starts', () => {
    expect(nextPrice(steps, winter('19:00'), KYIV, lot)).toEqual({ priceMinor: 7000, at: new Date('2026-12-28T18:00:00Z') });
    expect(nextPrice(steps, winter('20:30'), KYIV, { ...lot, currentMinor: 7000 })).toEqual({
      priceMinor: 5000,
      at: new Date('2026-12-28T19:00:00Z'),
    });
  });

  it('skips a step that would not lower the price', () => {
    expect(nextPrice(steps, winter('19:00'), KYIV, { ...lot, currentMinor: 6000 })).toEqual({
      priceMinor: 5000,
      at: new Date('2026-12-28T19:00:00Z'),
    });
  });

  it('is null after the last step, when the floor blocks it, or when the step is after pickup', () => {
    expect(nextPrice(steps, winter('21:10'), KYIV, { ...lot, currentMinor: 5000 })).toBeNull();
    expect(nextPrice(steps, winter('19:00'), KYIV, { ...lot, floorMinor: 9000 })).toBeNull();
    expect(nextPrice(steps, winter('19:00'), KYIV, { ...lot, pickupTo: winter('20:00') })).toBeNull();
  });
});

describe('stepIssues', () => {
  it('accepts up to three steps with growing discounts', () => {
    expect(stepIssues(steps)).toEqual([]);
    expect(stepIssues([])).toEqual([]);
  });

  it.each([
    [[{ startsAt: '25:00', percent: 30 }], 'steps[0].starts_at'],
    [[{ startsAt: '8:00', percent: 30 }], 'steps[0].starts_at'],
    [[{ startsAt: '20:00', percent: 9 }], 'steps[0].percent'],
    [[{ startsAt: '20:00', percent: 71 }], 'steps[0].percent'],
    [[{ startsAt: '20:00', percent: 30.5 }], 'steps[0].percent'],
    [[{ startsAt: '20:00', percent: 30 }, { startsAt: '20:00', percent: 40 }], 'steps[1].starts_at'],
    [[{ startsAt: '20:00', percent: 50 }, { startsAt: '21:00', percent: 50 }], 'steps[1].percent'],
    [[{ startsAt: '21:00', percent: 30 }, { startsAt: '20:00', percent: 50 }], 'steps[1].percent'],
    [
      [
        { startsAt: '18:00', percent: 10 },
        { startsAt: '19:00', percent: 20 },
        { startsAt: '20:00', percent: 30 },
        { startsAt: '21:00', percent: 40 },
      ],
      'steps',
    ],
  ])('rejects %j at %s', (input, field) => {
    expect(stepIssues(input).map((issue) => issue.field)).toContain(field);
  });
});
