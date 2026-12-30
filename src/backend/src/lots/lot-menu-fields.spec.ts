import 'reflect-metadata';
import { toLotResponse, toVenueLotResponse } from './lots.dto';
import type { FeedLotRecord, LotRecord } from './lots.repository';
import { withFeedSurpriseFields, withVenueSurpriseFields } from './surprise/surprise-response';

const lot = (overrides: Partial<LotRecord> = {}): LotRecord => ({
  id: 'lot-1',
  venueId: 'venue-1',
  menuItemId: 'item-1',
  name: 'Круасан',
  description: null,
  basePriceMinor: 4500,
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
  menuPriceMinor: 9000,
  menuPhotoUrl: 'https://img.example.com/croissant.jpg',
  minMarkupPercent: 0,
  referencePriceMinor: 9000,
  ownRegularPriceMinor: null,
  closingDiscount: false,
  closingDiscountPercent: null,
  isSurprise: false,
  venueTimezone: 'Europe/Kyiv',
  closingSteps: [],
  ...overrides,
});

const feedLot = (overrides: Partial<LotRecord> = {}): FeedLotRecord => ({
  ...lot(overrides),
  venue: { id: 'venue-1', name: 'Кавʼярня', address: 'Київ', latitude: 50.45, longitude: 30.52 },
  category: null,
});

describe('photo and regular price from the menu item (staff VenueLot)', () => {
  it('gives the menu photo and the menu price of a lot made from a menu item', () => {
    const response = withVenueSurpriseFields(toVenueLotResponse(lot(), 'cashier'), undefined);
    expect(response).toMatchObject({ photo_url: 'https://img.example.com/croissant.jpg', regular_price_minor: 9000 });
  });

  it('gives the full price of a bundle and no photo', () => {
    const bundle = lot({ menuItemId: null, menuPriceMinor: null, menuPhotoUrl: null, isBundle: true, referencePriceMinor: 12000 });
    expect(withVenueSurpriseFields(toVenueLotResponse(bundle, 'admin'), undefined)).toMatchObject({ photo_url: null, regular_price_minor: 12000 });
  });

  it('keeps both null for a lot outside the menu', () => {
    const own = lot({ menuItemId: null, menuPriceMinor: null, menuPhotoUrl: null, referencePriceMinor: 4500 });
    expect(withVenueSurpriseFields(toVenueLotResponse(own, 'admin'), undefined)).toMatchObject({ photo_url: null, regular_price_minor: null });
  });

  it('keeps the pack photo of a surprise', () => {
    const surprise = lot({ menuItemId: null, menuPriceMinor: null, menuPhotoUrl: null, isSurprise: true, referencePriceMinor: null });
    const fields = {
      isSurprise: true,
      estimatedValueMinor: 9000,
      surpriseHint: null,
      menuItemIds: [],
      estimatedValueManual: false,
      priceManual: false,
      priceFloorMinor: null,
      photoKey: 'lot-photos/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.jpg',
    };
    const response = withVenueSurpriseFields(toVenueLotResponse(surprise, 'admin'), fields);
    expect(response.photo_url).toBe('/v1/venue/lots/lot-1/photo?v=22222222-2222-2222-2222-222222222222');
    expect(response.regular_price_minor).toBeNull();
  });
});

describe('photo from the menu item (B2C Lot)', () => {
  it('gives the menu photo of a plain lot', () => {
    expect(withFeedSurpriseFields(toLotResponse(feedLot()), undefined, 'https://b2b.example.com').photo_url).toBe('https://img.example.com/croissant.jpg');
  });

  it('gives the B2C module the regular price (pending field): the menu price, or the venue\'s own outside the menu', () => {
    expect(toLotResponse(feedLot()).regular_price_minor).toBe(9000);
    expect(toLotResponse(feedLot({ menuItemId: null, menuPriceMinor: null, ownRegularPriceMinor: 9500 })).regular_price_minor).toBe(9500);
    expect(toLotResponse(feedLot({ menuItemId: null, menuPriceMinor: null })).regular_price_minor).toBeNull();
  });
});
