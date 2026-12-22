import { randomBytes } from 'node:crypto';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';

/**
 * Development stand-in for the Poster API: `npm run fake-poster`, then set
 * POSTER_API_BASE_URL=http://127.0.0.1:<port>/api in src/backend/.env and connect with the printed key.
 * Answers like Poster: `GET /api/<method>?token=...` → `{ response }`, a wrong key → error 11.
 * Only menu.getProducts and storage.getStorageLeftovers. Never part of the production routes.
 * Self-contained on purpose (only node: imports), so Node runs this file directly.
 *
 * FAKE_POSTER_PORT (default 18700), FAKE_POSTER_TOKEN (default: a new random key, printed at start).
 */

const port = Number(process.env.FAKE_POSTER_PORT ?? '18700');
const token = process.env.FAKE_POSTER_TOKEN ?? `${randomBytes(16).toString('hex')}:${randomBytes(6).toString('hex')}`;

const spot = (price: string): { spot_id: string; price: string; visible: '1' } => ({ spot_id: '1', price, visible: '1' });

/** type: 1 semi-finished (not imported), 2 dish, 3 goods; prices and cost in kopecks, as strings. */
const PRODUCTS = [
  { product_id: '101', product_name: 'Круасан з мигдалем', menu_category_id: '11', category_name: 'Випічка', type: '3', cost: '3200', unit: 'p', weight_flag: '0', ingredient_id: '5001', spots: [spot('6500')] },
  { product_id: '102', product_name: 'Борщ з пампушками', menu_category_id: '12', category_name: 'Перші страви', type: '2', cost: '4100', unit: 'p', weight_flag: '0', spots: [spot('9500')] },
  { product_id: '103', product_name: 'Сирник', menu_category_id: '11', category_name: 'Випічка', type: '3', cost: '2100', unit: 'p', weight_flag: '0', ingredient_id: '5003', spots: [spot('4800')] },
  { product_id: '201', product_name: 'Заготовка тіста', menu_category_id: '13', category_name: 'Заготовки', type: '1', cost: '1200', unit: 'kg', weight_flag: '0', spots: [{ spot_id: '1', price: '0', visible: '0' }] },
  { product_id: '301', product_name: 'Сир на вагу', menu_category_id: '14', category_name: 'Сири', type: '3', cost: '15000', unit: 'kg', weight_flag: '1', ingredient_id: '5002', spots: [spot('32000')] },
];

const LEFTOVERS = [
  { ingredient_id: '5001', ingredient_name: 'Круасан з мигдалем', ingredient_left: '6', ingredient_unit: 'p', ingredients_type: '1', storage_ingredient_left: '6', prime_cost: '3200', hidden: '0' },
  { ingredient_id: '5003', ingredient_name: 'Сирник', ingredient_left: '3', ingredient_unit: 'p', ingredients_type: '1', storage_ingredient_left: '3', prime_cost: '2100', hidden: '0' },
];

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${String(port)}`);
  const method = url.pathname.replace(/^\/api\//, '');
  // The key is in the query, so only the method is printed.
  process.stdout.write(`${new Date().toISOString()} ${req.method ?? ''} ${method}\n`);
  if (req.method !== 'GET' || !url.pathname.startsWith('/api/')) {
    send(res, 404, { error: { code: 404, message: 'Not found' } });
    return;
  }
  if (url.searchParams.get('token') !== token) {
    send(res, 200, { error: { code: 11, message: 'Bad access token' } });
    return;
  }
  if (method === 'menu.getProducts') send(res, 200, { response: PRODUCTS });
  else if (method === 'storage.getStorageLeftovers') send(res, 200, { response: LEFTOVERS });
  else send(res, 200, { error: { code: 30, message: 'Unknown method' } });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(
    `Fake Poster: http://127.0.0.1:${String(port)}/api\n` +
      `Set POSTER_API_BASE_URL=http://127.0.0.1:${String(port)}/api and connect with any account and the key:\n${token}\n`,
  );
});
