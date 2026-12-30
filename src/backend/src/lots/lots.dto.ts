import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  ValidationOptions,
} from 'class-validator';
import type { StaffRole } from '../auth/access-policy';
import { nextPrice } from './domain/closing-discount';
import { costFloor } from './domain/lot-price';
import type { FeedLotRecord, LotRecord, LotStatus } from './lots.repository';
import { LOT_STATUSES } from './lots.repository';

export const NAME_MAX = 200;
export const DESCRIPTION_MAX = 1000;
export const PRICE_MAX = 10_000_000;
export const QUANTITY_MAX = 100_000;
export const ALLERGENS_MAX = 20;
export const ALLERGEN_MAX_LENGTH = 50;
export const BUNDLE_MIN = 2;
export const BUNDLE_MAX = 3;
export const VENUE_PAGE_DEFAULT = 50;
export const VENUE_PAGE_MAX = 100;
export const CURSOR_MAX_LENGTH = 200;

/** ISO 8601 date-time with a time zone (`Z` or `±hh:mm`), as the contract requires for every time. */
const DATE_TIME_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

export function IsDateTimeWithZone(options?: ValidationOptions): PropertyDecorator {
  return Matches(DATE_TIME_WITH_ZONE, { message: '$property must be an ISO 8601 date-time with a time zone', ...options });
}

/** The field may be left out, but not sent as null (its column is NOT NULL). */
export function IsOptionalNotNull(): PropertyDecorator {
  return ValidateIf((_object: unknown, value: unknown) => value !== undefined);
}

export class BundleItemInput {
  @IsString()
  @Length(1, NAME_MAX)
  name!: string;

  @IsInt()
  @Min(1)
  @Max(QUANTITY_MAX)
  quantity!: number;
}

export class CreateLotRequest {
  @IsOptional()
  @IsUUID()
  menu_item_id?: string | null;

  @IsString()
  @Length(1, NAME_MAX)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string | null;

  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  base_price_minor!: number;

  @IsInt()
  @Min(1)
  @Max(QUANTITY_MAX)
  quantity!: number;

  @IsString()
  @IsDateTimeWithZone()
  pickup_from!: string;

  @IsString()
  @IsDateTimeWithZone()
  pickup_to!: string;

  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(ALLERGENS_MAX)
  @IsString({ each: true })
  @Length(1, ALLERGEN_MAX_LENGTH, { each: true })
  allergens?: string[];

  @IsOptionalNotNull()
  @IsArray()
  @ArrayMinSize(BUNDLE_MIN)
  @ArrayMaxSize(BUNDLE_MAX)
  @ValidateNested({ each: true })
  @Type(() => BundleItemInput)
  bundle_items?: BundleItemInput[];

  /** The full price of a bundle (sum of its menu prices), the base of «Знижка до закриття» (PRD 6); bundles only. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  regular_price_minor?: number | null;
}

/** `menu_item_id` and the bundle composition cannot be changed (design doc, API-REQ-24). */
export class UpdateLotRequest {
  @IsInt()
  @Min(1)
  version!: number;

  @IsOptionalNotNull()
  @IsString()
  @Length(1, NAME_MAX)
  name?: string;

  /** The lot's own switch of «Знижка до закриття» (PRD 6, FR-CD-06); not for a surprise. */
  @IsOptionalNotNull()
  @IsBoolean()
  closing_discount?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string | null;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  base_price_minor?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(QUANTITY_MAX)
  quantity?: number;

  @IsOptionalNotNull()
  @IsString()
  @IsDateTimeWithZone()
  pickup_from?: string;

  @IsOptionalNotNull()
  @IsString()
  @IsDateTimeWithZone()
  pickup_to?: string;

  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(ALLERGENS_MAX)
  @IsString({ each: true })
  @Length(1, ALLERGEN_MAX_LENGTH, { each: true })
  allergens?: string[];
}

export class ListVenueLotsQuery {
  @IsOptional()
  @IsIn(LOT_STATUSES)
  status?: LotStatus;

  @IsOptional()
  @IsString()
  @MaxLength(CURSOR_MAX_LENGTH)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(VENUE_PAGE_MAX)
  limit?: number;
}

export interface BundleItemResponse {
  name: string;
  quantity: number;
}

/** `VenueLot` schema of the contract; built explicitly so internal columns never leak into a response. */
export interface VenueLotResponse {
  id: string;
  menu_item_id: string | null;
  name: string;
  description: string | null;
  base_price_minor: number;
  currency: 'UAH';
  quantity: number;
  pickup_from: string;
  pickup_to: string;
  allergens: string[];
  is_bundle: boolean;
  bundle_items: BundleItemResponse[];
  status: LotStatus;
  /** `pos` for a lot of the POS stock import, `manual` otherwise (Snap & Sell or by hand). */
  source: 'manual' | 'pos';
  /** The price is below the cost floor of the linked menu item (PRD 4.12); a hint, the price is still saved. */
  below_cost: boolean;
  /** «Звичайна ціна» (the price struck through): the linked menu item's price, a bundle's full price; null otherwise. */
  regular_price_minor: number | null;
  /** Photo of the linked menu item; a surprise gets its pack photo instead; null otherwise. */
  photo_url: string | null;
  /** Admin only (PRD 4.13): the cost floor; null without a linked item with a known cost. */
  price_floor_minor?: number | null;
  /** «Знижка до закриття» (PRD 6): the lot's switch, the applied step and the next lower price. */
  closing_discount: boolean;
  closing_discount_percent: number | null;
  next_price_minor: number | null;
  next_price_at: string | null;
  version: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

/** The applied step and the next lower price of an active lot (FR-CD-09); `now` is a parameter for tests. */
export function closingFields(
  lot: LotRecord,
  now: Date = new Date(),
): { closing_discount_percent: number | null; next_price_minor: number | null; next_price_at: string | null } {
  const floor = lot.menuCostPriceMinor === null ? null : costFloor(lot.menuCostPriceMinor, lot.minMarkupPercent);
  const next =
    lot.status === 'active' && lot.closingDiscount && !lot.isSurprise && lot.referencePriceMinor !== null
      ? nextPrice(lot.closingSteps, now, lot.venueTimezone, {
          referenceMinor: lot.referencePriceMinor,
          currentMinor: lot.basePriceMinor,
          floorMinor: floor,
          pickupTo: lot.pickupTo,
        })
      : null;
  return {
    closing_discount_percent: lot.closingDiscountPercent,
    next_price_minor: next?.priceMinor ?? null,
    next_price_at: next?.at.toISOString() ?? null,
  };
}

/** The menu price of a lot made from a menu item, the full price of a bundle; a lot outside the menu has none. */
function regularPrice(lot: LotRecord): number | null {
  if (lot.menuItemId !== null) return lot.menuPriceMinor;
  return lot.isBundle ? lot.referencePriceMinor : lot.ownRegularPriceMinor;
}

/** Built per role: a cashier never sees the cost floor (PRD 4.13). */
export function toVenueLotResponse(lot: LotRecord, role: StaffRole): VenueLotResponse {
  const floor = lot.menuCostPriceMinor === null ? null : costFloor(lot.menuCostPriceMinor, lot.minMarkupPercent);
  const response: VenueLotResponse = {
    id: lot.id,
    menu_item_id: lot.menuItemId,
    name: lot.name,
    description: lot.description,
    base_price_minor: lot.basePriceMinor,
    currency: 'UAH',
    quantity: lot.quantity,
    pickup_from: lot.pickupFrom.toISOString(),
    pickup_to: lot.pickupTo.toISOString(),
    allergens: lot.allergens,
    is_bundle: lot.isBundle,
    bundle_items: lot.bundleItems,
    status: lot.status,
    source: lot.fromPos ? 'pos' : 'manual',
    below_cost: floor !== null && lot.basePriceMinor < floor,
    regular_price_minor: regularPrice(lot),
    photo_url: lot.menuPhotoUrl,
    closing_discount: lot.closingDiscount,
    ...closingFields(lot),
    version: lot.version,
    published_at: lot.publishedAt?.toISOString() ?? null,
    created_at: lot.createdAt.toISOString(),
    updated_at: lot.updatedAt.toISOString(),
  };
  if (role === 'admin') response.price_floor_minor = floor;
  return response;
}

export const FEED_PAGE_MAX = 200;

export class LotsFeedQuery {
  @IsOptional()
  @IsString()
  @IsDateTimeWithZone()
  updated_since?: string;

  @IsOptional()
  @IsString()
  @MaxLength(CURSOR_MAX_LENGTH)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(FEED_PAGE_MAX)
  limit?: number;
}

/** `Lot` schema of the B2C contract: no internal fields (version, menu_item_id, published_at), never a draft. */
export interface LotResponse {
  id: string;
  venue: { id: string; name: string; address: string; location: { lat: number; lng: number } };
  name: string;
  description: string | null;
  category: string | null;
  base_price_minor: number;
  /** «Звичайна ціна», struck through next to the price: menu price, full bundle price or the venue's own; pending agreement. */
  regular_price_minor: number | null;
  /** «Знижка до закриття» (PRD 6, FR-CD-09); pending agreement with the B2C module. */
  closing_discount_percent: number | null;
  next_price_minor: number | null;
  next_price_at: string | null;
  currency: 'UAH';
  quantity: number;
  pickup_from: string;
  pickup_to: string;
  allergens: string[];
  photo_url: string | null;
  is_bundle: boolean;
  bundle_items: BundleItemResponse[];
  status: Exclude<LotStatus, 'draft'>;
  updated_at: string;
}

export function toLotResponse(lot: FeedLotRecord): LotResponse {
  if (lot.status === 'draft') throw new Error('A draft lot must never reach the B2C module');
  return {
    id: lot.id,
    venue: {
      id: lot.venue.id,
      name: lot.venue.name,
      address: lot.venue.address,
      location: { lat: lot.venue.latitude, lng: lot.venue.longitude },
    },
    name: lot.name,
    description: lot.description,
    category: lot.category,
    base_price_minor: lot.basePriceMinor,
    regular_price_minor: regularPrice(lot),
    ...closingFields(lot),
    currency: 'UAH',
    quantity: lot.quantity,
    pickup_from: lot.pickupFrom.toISOString(),
    pickup_to: lot.pickupTo.toISOString(),
    allergens: lot.allergens,
    // The linked menu item's photo; a surprise's pack photo replaces it (`withFeedSurpriseFields`).
    photo_url: lot.menuPhotoUrl,
    is_bundle: lot.isBundle,
    bundle_items: lot.bundleItems,
    status: lot.status,
    updated_at: lot.updatedAt.toISOString(),
  };
}
