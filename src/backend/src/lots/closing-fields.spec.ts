import 'reflect-metadata';
import { closingFields } from './lots.dto';
import type { LotRecord } from './lots.repository';

const lot = (overrides: Partial<LotRecord> = {}): LotRecord => ({
  id: 'lot-1',
  venueId: 'venue-1',
  menuItemId: 'item-1',
  name: 'Круасан',
  description: null,
  basePriceMinor: 9000,
  quantity: 3,
  pickupFrom: new Date('2026-12-28T17:00:00Z'),
  pickupTo: new Date('2026-12-28T20:30:00Z'),
  allergens: [],
  isBundle: false,
  bundleItems: [],
  status: 'active',
  version: 1,
  publishedAt: new Date('2026-12-28T16:00:00Z'),
  createdAt: new Date('2026-12-28T16:00:00Z'),
  updatedAt: new Date('2026-12-28T16:00:00Z'),
  position: { at: '2026-12-28T16:00:00.000000Z', id: 'lot-1' },
  fromPos: false,
  menuCostPriceMinor: null,
  menuPriceMinor: null,
  menuPhotoUrl: null,
  minMarkupPercent: 0,
  referencePriceMinor: 10000,
  ownRegularPriceMinor: null,
  closingDiscount: true,
  closingDiscountPercent: null,
  isSurprise: false,
  venueTimezone: 'Europe/Kyiv',
  closingSteps: [
    { startsAt: '20:00', percent: 30 },
    { startsAt: '21:00', percent: 50 },
  ],
  ...overrides,
});

// 19:00 in Kyiv (winter, UTC+2).
const now = new Date('2026-12-28T17:00:00Z');

describe('closingFields (FR-CD-09)', () => {
  it('gives the next lower price and its time to the feed (TC-4.1)', () => {
    expect(closingFields(lot(), now)).toEqual({ closing_discount_percent: null, next_price_minor: 7000, next_price_at: '2026-12-28T18:00:00.000Z' });
  });

  it.each([
    ['the lot is switched off', { closingDiscount: false }],
    ['a surprise', { isSurprise: true, referencePriceMinor: null }],
    ['a draft', { status: 'draft' as const }],
    ['the venue schedule is off', { closingSteps: [] }],
  ])('is null when %s', (_case, overrides) => {
    expect(closingFields(lot(overrides), now)).toMatchObject({ next_price_minor: null, next_price_at: null });
  });

  it('keeps the applied step', () => {
    expect(closingFields(lot({ basePriceMinor: 7000, closingDiscountPercent: 30 }), new Date('2026-12-28T18:30:00Z')).closing_discount_percent).toBe(30);
  });
});
