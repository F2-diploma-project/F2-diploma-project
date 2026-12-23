import type { PosMenuItemInput } from '../catalog/catalog.service';

/** A menu item ready for the catalog: only sellable items, prices and cost in minor units. */
export type PosMenuProduct = PosMenuItemInput;

export interface PosMenu {
  products: PosMenuProduct[];
  /** Items the POS listed that are not imported (semi-finished, sold by weight, without a price). */
  skipped: number;
}

/** One stock leftover row of goods: the POS stock key (Poster: the goods' ingredient_id), amount and unit. */
export interface PosLeftover {
  stockId: string;
  /** May be fractional or negative, as the POS reports it. */
  left: number;
  /** `p` pieces, `kg`, `l`. */
  unit: string;
}

/**
 * A POS system as the integration sees it; Poster is the only one now, another (Syrve, PRD 4.10) gets its own adapter.
 * A rejected token raises PosTokenRejectedError; any other failure raises PosUnavailableError.
 */
export interface PosProvider {
  /** Reads the menu; also the check of a new token on connect. */
  fetchMenu(token: string): Promise<PosMenu>;
  /**
   * The account name the token belongs to (Poster: COMPANY_ID of settings.getAllSettings), normalised like a typed
   * account. Poster answers a token on any subdomain, so connect binds the typed account to the token with this.
   */
  fetchAccount(token: string): Promise<string>;
  /** Reads the stock leftovers of all storages. */
  fetchLeftovers(token: string): Promise<PosLeftover[]>;
}

/** The POS refused the token (Poster error 11). Never retried. */
export class PosTokenRejectedError extends Error {
  constructor() {
    super('POS rejected the access token');
    this.name = 'PosTokenRejectedError';
  }
}

/**
 * The POS did not answer usably: network error, timeout, 5xx, bad JSON or an API error other than a rejected token.
 * The message never carries the request URL (it holds the token) or the provider's own text.
 */
export class PosUnavailableError extends Error {
  constructor(readonly reason: 'network' | 'timeout' | 'http' | 'bad_response' | 'api_error') {
    super(`POS is unavailable (${reason})`);
    this.name = 'PosUnavailableError';
  }
}
