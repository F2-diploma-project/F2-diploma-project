import type { PosLeftover, PosMenu, PosMenuProduct, PosProvider } from '../pos-provider.port';
import { PosTokenRejectedError, PosUnavailableError } from '../pos-provider.port';
import { ACCOUNT_MAX, normalizePosterAccount } from '../pos.dto';

export const DEFAULT_POSTER_API_BASE_URL = 'https://joinposter.com/api';
const REQUEST_TIMEOUT_MS = 5000;
/** Poster's "Bad access token". */
const TOKEN_REJECTED_CODE = 11;
/** `type` of menu.getProducts: 1 semi-finished (never sold), 2 dish, 3 goods. */
const IMPORTED_TYPES = new Set(['2', '3']);
const NAME_MAX = 200;
const CATEGORY_NAME_MAX = 100;
const PRICE_MAX = 10_000_000;
const FALLBACK_CATEGORY = 'Без категорії';
/** `ingredients_type` of storage.getStorageLeftovers: 1 ingredient, 2 goods. Only goods become lots. */
const GOODS_LEFTOVER_TYPE = '2';
const ACCOUNT_NAME = new RegExp(`^[a-z0-9-]{1,${String(ACCOUNT_MAX)}}$`);

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Poster sends numbers as strings; only a whole, non-negative number of minor units is accepted. */
function minorUnits(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d+(\.0+)?$/.test(text.trim())) return null;
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : null;
}

/** A POS id fits menu_items.external_id (varchar 64). */
function idOf(value: unknown): string | null {
  const text = typeof value === 'number' ? String(value) : value;
  return typeof text === 'string' && /^[0-9A-Za-z_-]{1,64}$/.test(text) ? text : null;
}

/** The stock key of goods; dishes and semi-finished products have ingredient_id "0" (no leftover row of their own). */
function stockIdOf(value: unknown): string | null {
  const id = idOf(value);
  return id === null || /^0+$/.test(id) ? null : id;
}

function textOf(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, max);
  return text === '' ? null : text;
}

/** Price of the first spot (point of sale) where the product is visible. */
function firstVisiblePrice(spots: unknown): number | null {
  if (!Array.isArray(spots)) return null;
  const spot = spots.find((s): s is Json => isObject(s) && String(s.visible) === '1');
  return spot ? minorUnits(spot.price) : null;
}

/**
 * One menu.getProducts item → a catalog item, or null when it is not imported:
 * only dishes and goods, not sold by weight, with a visible price within the catalog limits.
 */
export function toPosMenuProduct(raw: unknown): PosMenuProduct | null {
  if (!isObject(raw)) return null;
  if (!IMPORTED_TYPES.has(String(raw.type)) || String(raw.weight_flag) === '1') return null;
  const externalId = idOf(raw.product_id);
  const name = textOf(raw.product_name, NAME_MAX);
  const price = firstVisiblePrice(raw.spots);
  if (externalId === null || name === null || price === null || price < 1 || price > PRICE_MAX) return null;
  const cost = raw.cost === undefined || raw.cost === null || raw.cost === '' ? null : minorUnits(raw.cost);
  return {
    externalId,
    externalStockId: String(raw.type) === '3' ? stockIdOf(raw.ingredient_id) : null,
    name,
    categoryName: textOf(raw.category_name, CATEGORY_NAME_MAX) ?? FALLBACK_CATEGORY,
    basePriceMinor: price,
    costPriceMinor: cost,
  };
}

/**
 * One storage.getStorageLeftovers row → a leftover of goods, or null when it is not goods (an ingredient) or unusable
 * (no id, not a number). Poster has no leftover rows for dishes (tech cards).
 */
export function toPosLeftover(raw: unknown): PosLeftover | null {
  if (!isObject(raw)) return null;
  if (String(raw.ingredients_type) !== GOODS_LEFTOVER_TYPE) return null;
  const stockId = stockIdOf(raw.ingredient_id);
  const text = typeof raw.ingredient_left === 'number' ? String(raw.ingredient_left) : raw.ingredient_left;
  if (stockId === null || typeof text !== 'string' || !/^-?\d+(\.\d+)?$/.test(text.trim())) return null;
  const left = Number(text);
  if (!Number.isFinite(left)) return null;
  return { stockId, left, unit: typeof raw.ingredient_unit === 'string' ? raw.ingredient_unit : '' };
}

/**
 * Poster web API client (https://dev.joinposter.com/docs/v3/web). The token travels only in the query string
 * (`GET <base>/<method>?token=...`), so the URL is never logged or put into an error.
 */
export class PosterClient implements PosProvider {
  private readonly baseUrl: string;

  constructor(baseUrl: string | undefined) {
    this.baseUrl = (baseUrl ?? DEFAULT_POSTER_API_BASE_URL).replace(/\/+$/, '');
  }

  async fetchMenu(token: string): Promise<PosMenu> {
    const response = await this.call('menu.getProducts', token);
    if (!Array.isArray(response)) throw new PosUnavailableError('bad_response');
    const products = response.map(toPosMenuProduct).filter((p): p is PosMenuProduct => p !== null);
    return { products, skipped: response.length - products.length };
  }

  /** settings.getAllSettings → COMPANY_ID, the account name of the token (e.g. `pekarnia-zhito`). */
  async fetchAccount(token: string): Promise<string> {
    const response = await this.call('settings.getAllSettings', token);
    if (!isObject(response)) throw new PosUnavailableError('bad_response');
    const account = normalizePosterAccount(response.COMPANY_ID);
    if (typeof account !== 'string' || !ACCOUNT_NAME.test(account)) throw new PosUnavailableError('bad_response');
    return account;
  }

  async fetchLeftovers(token: string): Promise<PosLeftover[]> {
    const response = await this.call('storage.getStorageLeftovers', token);
    if (!Array.isArray(response)) throw new PosUnavailableError('bad_response');
    return response.map(toPosLeftover).filter((l): l is PosLeftover => l !== null);
  }

  private async call(method: string, token: string): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/${method}`);
    url.searchParams.set('token', token);
    let body: unknown;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!response.ok) throw new PosUnavailableError('http');
      body = await response.json();
    } catch (error) {
      if (error instanceof PosUnavailableError) throw error;
      // The cause is dropped on purpose: fetch errors can name the URL, and the URL holds the token.
      const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
      throw new PosUnavailableError(timedOut ? 'timeout' : error instanceof SyntaxError ? 'bad_response' : 'network');
    }
    if (!isObject(body)) throw new PosUnavailableError('bad_response');
    if (isObject(body.error)) {
      if (Number(body.error.code) === TOKEN_REJECTED_CODE) throw new PosTokenRejectedError();
      throw new PosUnavailableError('api_error');
    }
    if (!('response' in body)) throw new PosUnavailableError('bad_response');
    return body.response;
  }
}
