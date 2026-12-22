import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { ALLERGEN_MAX_LENGTH, ALLERGENS_MAX, IsOptionalNotNull, NAME_MAX, PRICE_MAX } from '../lots/lots.dto';
import type { CategoryRecord, MenuItemRecord } from './catalog.repository';

export const CATEGORY_NAME_MAX = 100;

export class CategoryRequest {
  @IsString()
  @Length(1, CATEGORY_NAME_MAX)
  name!: string;
}

export class ListMenuItemsQuery {
  @IsOptional()
  @IsUUID()
  category_id?: string;
}

export class CreateMenuItemRequest {
  @IsString()
  @Length(1, NAME_MAX)
  name!: string;

  @IsUUID()
  category_id!: string;

  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  base_price_minor!: number;

  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(ALLERGENS_MAX)
  @IsString({ each: true })
  @Length(1, ALLERGEN_MAX_LENGTH, { each: true })
  allergens?: string[];
}

/** Only the fields to change, with the version the client read (optimistic locking, as for lots). */
export class UpdateMenuItemRequest {
  @IsInt()
  @Min(1)
  version!: number;

  @IsOptionalNotNull()
  @IsString()
  @Length(1, NAME_MAX)
  name?: string;

  @IsOptionalNotNull()
  @IsUUID()
  category_id?: string;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(PRICE_MAX)
  base_price_minor?: number;

  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(ALLERGENS_MAX)
  @IsString({ each: true })
  @Length(1, ALLERGEN_MAX_LENGTH, { each: true })
  allergens?: string[];
}

/** `Category` schema of docs/api/openapi.yaml. */
export interface CategoryResponse {
  id: string;
  name: string;
}

export function toCategoryResponse(category: CategoryRecord): CategoryResponse {
  return { id: category.id, name: category.name };
}

/** `MenuItem` schema of docs/api/openapi.yaml; built explicitly so internal columns never leak into a response. */
export interface MenuItemResponse {
  id: string;
  name: string;
  category_id: string;
  base_price_minor: number;
  allergens: string[];
  /** `manual` (added in the app) or `pos` (imported from the POS). */
  source: string;
  external_id: string | null;
  photo_url: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export function toMenuItemResponse(item: MenuItemRecord): MenuItemResponse {
  return {
    id: item.id,
    name: item.name,
    category_id: item.categoryId,
    base_price_minor: item.basePriceMinor,
    allergens: item.allergens,
    source: item.source,
    external_id: item.externalId,
    photo_url: item.photoUrl,
    version: item.version,
    created_at: item.createdAt.toISOString(),
    updated_at: item.updatedAt.toISOString(),
  };
}
