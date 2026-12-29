import { createApiClient } from '../../api/client';
import { createApiOfflineSender } from '../../api/data';
import { createFakeApi, json, tokenPair } from '../../__fixtures__/fakeApi';
import type { QueuedRedeem } from '../queue';

const BASE = 'http://api.test';
const action: QueuedRedeem = {
  id: '00000000-0000-4000-8000-000000000001',
  order_id: '11111111-0000-4000-8000-000000000001',
  ref: { confirmation_code: 'K7Q-4M2' },
  handed_over_at: '2026-12-29T12:12:00.000Z',
  allow_late: true,
  lot_name: 'Сет',
  quantity: 2,
};
const err = (status: number, code: string, details?: Record<string, unknown>) => json(status, { code, message: 'x', ...(details ? { details } : {}) });

async function send(reply: Parameters<typeof createFakeApi>[0][string][number]) {
  const fake = createFakeApi({ 'POST /v1/auth/login': [json(200, tokenPair(1))], 'POST /v1/venue/redemptions': [reply] });
  const client = createApiClient({ baseUrl: BASE, storage: fake.storage, fetchFn: fake.fetchFn, timeoutMs: 50 });
  await client.login('cashier.olena', 'pw');
  const result = await createApiOfflineSender(client)(action);
  return { result, body: fake.calls[1]?.body };
}

describe('відправник черги (PRD 8, FR-8.14, FR-8.19)', () => {
  it('надсилає код, ключ дії, замовлення, позначку «без звʼязку», час видачі й дозвіл на запізнення', async () => {
    const { result, body } = await send(json(200, { order_id: action.order_id, confirmation_code: 'K7Q-4M2', lot_name: 'Сет', quantity: 2, redeemed_at: action.handed_over_at, late: true }));
    expect(result).toEqual({ kind: 'ok' });
    expect(body).toEqual({ confirmation_code: 'K7Q-4M2', client_action_id: action.id, order_id: action.order_id, offline: true, handed_over_at: action.handed_over_at, allow_late: true });
  });

  it.each([
    ['мережа', 'offline' as const, { kind: 'retry' }],
    ['5xx', err(503, 'INTERNAL_ERROR'), { kind: 'retry' }],
    ['429', err(429, 'RATE_LIMITED', { retry_after_seconds: 42 }), { kind: 'wait', seconds: 42 }],
    ['видав інший', err(409, 'TOKEN_ALREADY_USED', { redeemed_at: '2026-12-29T12:10:00.000Z', by_this_action: false }), { kind: 'conflict', reason: 'used', at: '2026-12-29T12:10:00.000Z' }],
    ['повернено', err(409, 'ORDER_REFUNDED', { order_id: action.order_id }), { kind: 'conflict', reason: 'refunded', at: null }],
    ['вікно минуло', err(410, 'TOKEN_EXPIRED', { expired_at: '2026-12-29T12:00:00.000Z' }), { kind: 'conflict', reason: 'window', at: '2026-12-29T12:00:00.000Z' }],
    ['старша за 24 год', err(400, 'VALIDATION_ERROR'), { kind: 'conflict', reason: 'stale', at: null }],
    ['не знайдено', err(404, 'TOKEN_NOT_FOUND'), { kind: 'conflict', reason: 'other', at: null }],
    ['чужий ключ', err(409, 'IDEMPOTENCY_KEY_REUSED'), { kind: 'conflict', reason: 'other', at: null }],
  ])('%s → %o', async (_name, reply, expected) => {
    expect((await send(reply)).result).toEqual(expected);
  });
});
