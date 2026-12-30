import { publicLotPhotoUrl, staffLotPhotoUrl } from '../lot-photo-url';
import type { LotResponse, VenueLotResponse } from '../lots.dto';
import type { FeedSurpriseFields, SurpriseFields } from './surprise.repository';

/** `VenueLot` with the surprise fields; a plain lot gets `is_surprise: false`, nulls and no items. */
export type VenueLotWithSurprise = VenueLotResponse & {
  is_surprise: boolean;
  estimated_value_minor: number | null;
  surprise_hint: string | null;
  menu_item_ids: string[];
  estimated_value_manual: boolean;
  price_manual: boolean;
};

/** B2C `Lot` with the surprise fields agreed as pending with Theme 1; never the menu items. */
export type LotWithSurprise = LotResponse & {
  is_surprise: boolean;
  estimated_value_minor: number | null;
  surprise_hint: string | null;
};

export function withVenueSurpriseFields(lot: VenueLotResponse, fields: SurpriseFields | undefined): VenueLotWithSurprise {
  // A surprise has no linked item, so its «не в збиток» floor is the pack's; the admin-only field stays admin-only.
  const floor = fields?.isSurprise ? fields.priceFloorMinor : undefined;
  const pricing =
    floor === undefined
      ? {}
      : { below_cost: floor !== null && lot.base_price_minor < floor, ...('price_floor_minor' in lot ? { price_floor_minor: floor } : {}) };
  return {
    ...lot,
    ...pricing,
    is_surprise: fields?.isSurprise ?? false,
    estimated_value_minor: fields?.estimatedValueMinor ?? null,
    surprise_hint: fields?.surpriseHint ?? null,
    menu_item_ids: fields?.menuItemIds ?? [],
    estimated_value_manual: fields?.estimatedValueManual ?? false,
    price_manual: fields?.priceManual ?? false,
    // Own photo (a surprise's pack, a lot outside the menu); otherwise the menu item's photo.
    photo_url: fields?.isSurprise || fields?.photoKey ? staffLotPhotoUrl(lot.id, fields.photoKey) : lot.photo_url,
  };
}

/** `baseUrl` is `PUBLIC_BASE_URL`: a surprise's photo is served by our media route, plain lots keep theirs. */
export function withFeedSurpriseFields(lot: LotResponse, fields: FeedSurpriseFields | undefined, baseUrl: string): LotWithSurprise {
  return {
    ...lot,
    photo_url: fields?.isSurprise || fields?.photoKey ? publicLotPhotoUrl(baseUrl, lot.id, fields.photoKey) : lot.photo_url,
    is_surprise: fields?.isSurprise ?? false,
    estimated_value_minor: fields?.estimatedValueMinor ?? null,
    surprise_hint: fields?.surpriseHint ?? null,
  };
}
