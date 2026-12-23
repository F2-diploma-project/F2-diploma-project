import { createHash } from 'node:crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';

/**
 * In-process stand-in for the Poster API (https://dev.joinposter.com/docs/v3/web), for e2e tests.
 * Requests look like `GET <base>/<method>?token=...`, answers are `{ response: ... }` or `{ error: { code, message } }`.
 * Only what the integration reads: menu.getProducts, storage.getStorageLeftovers, settings.getAllSettings (COMPANY_ID,
 * the account the token belongs to), error 11 (bad token),
 * and a signed `stock` webhook builder. Never part of the production routes.
 */

/** `type` of menu.getProducts items, as in Poster's documentation: 1 semi-finished product, 2 dish, 3 product (goods). */
export const POSTER_TYPE = { semiFinished: '1', dish: '2', product: '3' } as const;

export interface PosterSpot {
  spot_id: string;
  /** Price in minor units (kopecks), as a string, as Poster sends it. */
  price: string;
  visible: '0' | '1';
}

export interface PosterProduct {
  product_id: string;
  product_name: string;
  menu_category_id: string;
  category_name: string;
  /** One of POSTER_TYPE. */
  type: string;
  /** Prime cost in minor units (kopecks); absent when Poster has none. */
  cost?: string;
  unit: string;
  weight_flag: '0' | '1';
  /** Goods (type 3): the key of their stock leftover row; dishes and semi-finished products: "0" (no leftover row). */
  ingredient_id: string;
  spots: PosterSpot[];
}

/**
 * `ingredients_type` of storage.getStorageLeftovers rows, as a real Poster account answers: only ingredients and goods
 * have leftovers. Dishes (tech cards) and semi-finished products have no leftover row of their own.
 */
export const LEFTOVER_TYPE = { ingredient: '1', goods: '2' } as const;

export interface PosterLeftover {
  ingredient_id: string;
  ingredient_name: string;
  ingredient_left: string;
  ingredient_unit: 'kg' | 'p' | 'l';
  /** One of LEFTOVER_TYPE. */
  ingredients_type: string;
  storage_ingredient_left: string;
  prime_cost: string;
  hidden: '0' | '1';
}

export interface FakePosterRequest {
  method: string;
  query: Record<string, string>;
  rawUrl: string;
}

/** The account (COMPANY_ID) a valid token belongs to unless `accounts` names another; the tests connect with it. */
export const DEFAULT_ACCOUNT = 'cafe-zhyto';

export const TOKEN_REJECTED = { error: { code: 11, message: 'Bad access token' } } as const;

/**
 * P1 (goods, 101), P2 (dish, 102) and P3 (goods, 103) are imported into the menu; only goods (P1, P3) can get lots from
 * the stock. I1 (semi-finished, 201) and W1 (sold by weight, 301) must be skipped.
 */
export const DEFAULT_PRODUCTS: PosterProduct[] = [
  {
    product_id: '101',
    product_name: 'Круасан з мигдалем',
    menu_category_id: '11',
    category_name: 'Випічка',
    type: POSTER_TYPE.product,
    cost: '3200',
    unit: 'p',
    weight_flag: '0',
    ingredient_id: '5001',
    spots: [{ spot_id: '1', price: '6500', visible: '1' }],
  },
  {
    product_id: '102',
    product_name: 'Борщ з пампушками',
    menu_category_id: '12',
    category_name: 'Перші страви',
    type: POSTER_TYPE.dish,
    cost: '4100',
    unit: 'p',
    weight_flag: '0',
    ingredient_id: '0',
    spots: [{ spot_id: '1', price: '9500', visible: '1' }],
  },
  {
    product_id: '103',
    product_name: 'Вода мінеральна',
    menu_category_id: '15',
    category_name: 'Напої',
    type: POSTER_TYPE.product,
    cost: '1500',
    unit: 'p',
    weight_flag: '0',
    ingredient_id: '5003',
    spots: [{ spot_id: '1', price: '4000', visible: '1' }],
  },
  {
    product_id: '201',
    product_name: 'Заготовка тіста',
    menu_category_id: '13',
    category_name: 'Заготовки',
    type: POSTER_TYPE.semiFinished,
    cost: '1200',
    unit: 'kg',
    weight_flag: '0',
    ingredient_id: '0',
    spots: [{ spot_id: '1', price: '0', visible: '0' }],
  },
  {
    product_id: '301',
    product_name: 'Сир на вагу',
    menu_category_id: '14',
    category_name: 'Сири',
    type: POSTER_TYPE.product,
    cost: '15000',
    unit: 'kg',
    weight_flag: '1',
    ingredient_id: '5002',
    spots: [{ spot_id: '1', price: '32000', visible: '1' }],
  },
];

export interface FakePoster {
  /** Base URL to give the app as POSTER_API_BASE_URL, e.g. http://127.0.0.1:18700/api. */
  baseUrl: string;
  /** Tokens the fake accepts; any other token gets error 11. */
  validTokens: Set<string>;
  /** COMPANY_ID that settings.getAllSettings answers per token; a token not listed belongs to DEFAULT_ACCOUNT. */
  accounts: Map<string, string>;
  products: PosterProduct[];
  leftovers: PosterLeftover[];
  /** Every request the fake received, in order. */
  requests: FakePosterRequest[];
  /** The next N requests with a valid token get HTTP 503 (Poster unavailable); counts down to 0. */
  failNext: number;
  /** When set, failNext applies only to this Poster method (e.g. `storage.getStorageLeftovers`). */
  failOnly: string | null;
  /** storage.getStorageLeftovers waits this long before answering (to act while a stock run is in flight). */
  leftoversDelayMs: number;
  reset: () => void;
  close: () => Promise<void>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

export async function startFakePoster(port: number): Promise<FakePoster> {
  const fake: FakePoster = {
    baseUrl: `http://127.0.0.1:${String(port)}/api`,
    validTokens: new Set<string>(),
    accounts: new Map<string, string>(),
    products: structuredClone(DEFAULT_PRODUCTS),
    leftovers: [],
    requests: [],
    failNext: 0,
    failOnly: null,
    leftoversDelayMs: 0,
    reset: () => {
      fake.validTokens.clear();
      fake.accounts.clear();
      fake.products = structuredClone(DEFAULT_PRODUCTS);
      fake.leftovers = [];
      fake.requests = [];
      fake.failNext = 0;
      fake.failOnly = null;
      fake.leftoversDelayMs = 0;
    },
    close: () => closeServer(server),
  };

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', fake.baseUrl);
    const method = url.pathname.replace(/^\/api\//, '');
    const query = Object.fromEntries(url.searchParams.entries());
    fake.requests.push({ method, query, rawUrl: req.url ?? '' });

    if (req.method !== 'GET' || !url.pathname.startsWith('/api/')) {
      send(res, 404, { error: { code: 404, message: 'Not found' } });
      return;
    }
    if (!query.token || !fake.validTokens.has(query.token)) {
      send(res, 200, TOKEN_REJECTED);
      return;
    }
    if (fake.failNext > 0 && (fake.failOnly === null || fake.failOnly === method)) {
      fake.failNext -= 1;
      send(res, 503, { error: { code: 503, message: 'Service unavailable' } });
      return;
    }
    if (method === 'menu.getProducts') {
      send(res, 200, { response: fake.products });
      return;
    }
    if (method === 'settings.getAllSettings') {
      const account = fake.accounts.get(query.token) ?? DEFAULT_ACCOUNT;
      send(res, 200, { response: { COMPANY_ID: account, company_name: `Заклад ${account}`, currency: { currency_code_iso: 'UAH' } } });
      return;
    }
    if (method === 'storage.getStorageLeftovers') {
      if (fake.leftoversDelayMs > 0) {
        setTimeout(() => {
          send(res, 200, { response: fake.leftovers });
        }, fake.leftoversDelayMs);
        return;
      }
      send(res, 200, { response: fake.leftovers });
      return;
    }
    send(res, 200, { error: { code: 30, message: 'Unknown method' } });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve();
    });
  });
  return fake;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
    server.closeAllConnections();
  });
}

export interface StockWebhookInput {
  account: string;
  secret: string;
  elementId: string;
  storageId: string;
  valueRelative: number;
  valueAbsolute: number;
  time?: string;
}

/** A `stock` webhook as Poster sends it: verify = md5(account;object;object_id;action;data;time;secret). */
export function buildStockWebhook(input: StockWebhookInput): Record<string, unknown> {
  const time = input.time ?? String(Math.floor(Date.now() / 1000));
  const data = JSON.stringify({
    type: '1',
    element_id: input.elementId,
    storage_id: input.storageId,
    value_relative: input.valueRelative,
    value_absolute: input.valueAbsolute,
  });
  const verify = createHash('md5')
    .update([input.account, 'stock', input.elementId, 'changed', data, time, input.secret].join(';'))
    .digest('hex');
  return { account: input.account, object: 'stock', object_id: input.elementId, action: 'changed', data, time, verify };
}
