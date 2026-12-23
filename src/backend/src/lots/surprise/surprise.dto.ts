import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DESCRIPTION_MAX, IsDateTimeWithZone, IsOptionalNotNull, PRICE_MAX, QUANTITY_MAX } from '../lots.dto';

export const SURPRISE_HINT_MAX = 100;
/** Technical cap on the items a surprise may draw from (architecture review §2). */
export const SURPRISE_ITEMS_MAX = 50;

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

/**
 * Body of `POST /v1/venue/lots` with `is_surprise: true` (PRD 4.7). The name, allergens and the link to a single
 * menu item are the server's: sending them is a validation error. Value and price are optional — left out, the
 * system suggests them; sent, they count as typed by the venue.
 */
export class CreateSurpriseRequest {
  @Equals(true)
  is_surprise!: true;

  @Transform(trim)
  @IsString()
  @Length(1, SURPRISE_HINT_MAX)
  surprise_hint!: string;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SURPRISE_ITEMS_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  menu_item_ids!: string[];

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  estimated_value_minor?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  base_price_minor?: number;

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
}

/** Body of `POST /v1/venue/lots/surprise-quote`: the items the venue ticked in the wizard. */
export class SurpriseQuoteRequest {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SURPRISE_ITEMS_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  menu_item_ids!: string[];
}

/** The system's suggestion for the wizard (PRD 4.4, 4.13.1): nothing is written. */
export interface SurpriseQuoteResponse {
  estimated_value_minor: number;
  suggested_price_minor: number | null;
  discount_percent: number;
  allergens: string[];
  /** Ticked items with no allergens given: the wizard warns that the buyer sees only the known ones. */
  menu_items_without_allergens: string[];
  /** Admin only (PRD 4.13): the pack's «не в збиток» floor; null without any known cost. */
  price_floor_minor?: number | null;
}

/** Fields that only a surprise PATCH may carry; any of them routes the body to `UpdateSurpriseRequest`. */
export const SURPRISE_UPDATE_FIELDS = ['menu_item_ids', 'estimated_value_minor', 'surprise_hint'] as const;

/**
 * Body of `PATCH /v1/venue/lots/{id}` for a surprise (PRD 4.13.4, 4.13.7). The type of a lot never changes, and the
 * name and allergens stay the server's, so `is_surprise`, `is_bundle`, `name` and `allergens` are rejected.
 */
export class UpdateSurpriseRequest {
  @IsInt()
  @Min(1)
  version!: number;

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
  @Min(1)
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
  @ArrayMinSize(1)
  @ArrayMaxSize(SURPRISE_ITEMS_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  menu_item_ids?: string[];

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  estimated_value_minor?: number;

  @IsOptionalNotNull()
  @Transform(trim)
  @IsString()
  @Length(1, SURPRISE_HINT_MAX)
  surprise_hint?: string;
}

/** What an edit of a surprise may carry, whichever DTO validated it (a plain-lot body may still name `name`). */
export interface SurpriseChanges {
  version: number;
  name?: string;
  allergens?: string[];
  description?: string | null;
  base_price_minor?: number;
  quantity?: number;
  pickup_from?: string;
  pickup_to?: string;
  menu_item_ids?: string[];
  estimated_value_minor?: number;
  surprise_hint?: string;
}
