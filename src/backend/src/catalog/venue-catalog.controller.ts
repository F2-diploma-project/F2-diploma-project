import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-policy';
import { CurrentUser, Roles } from '../auth/access-policy';
import { ApiError } from '../common/api-error';
import {
  CategoryRequest,
  CategoryResponse,
  CreateMenuItemRequest,
  ListMenuItemsQuery,
  MenuItemResponse,
  toCategoryResponse,
  toMenuItemResponse,
  UpdateMenuItemRequest,
} from './catalog.dto';
import { CatalogService } from './catalog.service';

const uuidPipe = (field: string): ParseUUIDPipe =>
  new ParseUUIDPipe({ exceptionFactory: () => ApiError.validation([{ field, issue: 'must be a UUID' }]) });

/** Venue categories: staff read them, only the admin changes them (design doc, SRS-FUN-20). */
@Controller('v1/venue/categories')
export class VenueCategoriesController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @Roles('admin', 'cashier')
  async list(@CurrentUser() user: AuthenticatedUser): Promise<{ items: CategoryResponse[] }> {
    return { items: (await this.catalog.listCategories(user.venueId)).map(toCategoryResponse) };
  }

  @Post()
  @Roles('admin')
  async create(@CurrentUser() user: AuthenticatedUser, @Body() body: CategoryRequest): Promise<CategoryResponse> {
    return toCategoryResponse(await this.catalog.createCategory(user.venueId, body.name));
  }

  @Patch(':categoryId')
  @Roles('admin')
  async rename(
    @CurrentUser() user: AuthenticatedUser,
    @Param('categoryId', uuidPipe('categoryId')) categoryId: string,
    @Body() body: CategoryRequest,
  ): Promise<CategoryResponse> {
    return toCategoryResponse(await this.catalog.renameCategory(user.userId, user.venueId, categoryId, body.name));
  }

  @Delete(':categoryId')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('categoryId', uuidPipe('categoryId')) categoryId: string,
  ): Promise<void> {
    await this.catalog.deleteCategory(user.userId, user.venueId, categoryId);
  }
}

/** Venue menu items: staff read them (a lot is made from a menu item), only the admin changes them. */
@Controller('v1/venue/menu-items')
export class VenueMenuItemsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @Roles('admin', 'cashier')
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMenuItemsQuery,
  ): Promise<{ items: MenuItemResponse[] }> {
    return { items: (await this.catalog.listItems(user.venueId, query.category_id)).map((item) => toMenuItemResponse(item, user.role)) };
  }

  @Post()
  @Roles('admin')
  async create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateMenuItemRequest): Promise<MenuItemResponse> {
    return toMenuItemResponse(await this.catalog.createItem(user.userId, user.venueId, body), user.role);
  }

  @Get(':menuItemId')
  @Roles('admin', 'cashier')
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('menuItemId', uuidPipe('menuItemId')) menuItemId: string,
  ): Promise<MenuItemResponse> {
    return toMenuItemResponse(await this.catalog.getItem(user.userId, user.venueId, menuItemId), user.role);
  }

  @Patch(':menuItemId')
  @Roles('admin')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('menuItemId', uuidPipe('menuItemId')) menuItemId: string,
    @Body() body: UpdateMenuItemRequest,
  ): Promise<MenuItemResponse> {
    return toMenuItemResponse(await this.catalog.updateItem(user.userId, user.venueId, menuItemId, body), user.role);
  }

  @Delete(':menuItemId')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('menuItemId', uuidPipe('menuItemId')) menuItemId: string,
  ): Promise<void> {
    await this.catalog.deleteItem(user.userId, user.venueId, menuItemId);
  }
}
