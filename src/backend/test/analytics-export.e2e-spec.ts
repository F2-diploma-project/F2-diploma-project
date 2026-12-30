import { DAY, insertLot, insertOrder, SECOND, venueMidnight } from './support/analytics-fixtures';
import { createTestApp, TestApp } from './support/test-app';

const HEADER = 'Дата;Час;Тип;Позиція;Кількість;Ціна, ₴;Сума, ₴;Видано;Сюрприз';

describe('Export for the accountant: GET /v1/venue/analytics/export', () => {
  let t: TestApp;
  let venueId: string;
  let adminToken: string;
  let cashierToken: string;
  let cashierId: string;
  let today: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue({ timezone: 'Europe/Kyiv' });
    await t.createStaff({ venueId, login: 'admin.iryna', role: 'admin' });
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
    adminToken = (await t.login('admin.iryna')).access_token;
    cashierToken = (await t.login('cashier.olena')).access_token;
    const result = await t.pool.query<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'Europe/Kyiv')::date, 'YYYY-MM-DD') AS d`);
    today = result.rows[0]?.d ?? '';
  });

  const get = (query: string, token = adminToken) =>
    t.http().get(`/v1/venue/analytics/export?${query}`).set('Authorization', `Bearer ${token}`).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => { done(null, Buffer.concat(chunks).toString('utf8')); });
    });

  async function localTime(at: Date): Promise<string> {
    const result = await t.pool.query<{ t: string }>(`SELECT to_char($1::timestamptz AT TIME ZONE 'Europe/Kyiv', 'HH24:MI') AS t`, [at]);
    return result.rows[0]?.t ?? '';
  }

  it('lists sales and write-offs of the period as a CSV file Excel opens', async () => {
    const now = Date.now();
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const ended = new Date(now - SECOND);
    const croissant = await insertLot(t.pool, { venueId, name: 'Круасан', priceMinor: 5000, quantity: 4, pickupFrom: midnight, pickupTo: ended });
    const boughtAt = new Date(now - 5 * 60 * SECOND);
    await insertOrder(t.pool, { venueId, lotId: croissant, quantity: 2, unitPriceMinor: 4750, purchasedAt: boughtAt, redeemed: { at: new Date(now - 60 * SECOND), cashierId } });
    await insertOrder(t.pool, { venueId, lotId: croissant, quantity: 1, unitPriceMinor: 4750, purchasedAt: new Date(now - 4 * 60 * SECOND) });
    await insertLot(t.pool, { venueId, name: '=HYPERLINK("x")', priceMinor: 1000, quantity: 2, status: 'withdrawn', pickupFrom: midnight, pickupTo: new Date(midnight.getTime() + DAY - SECOND) });
    await insertLot(t.pool, { venueId, name: 'Ще в продажу', priceMinor: 1000, quantity: 5, pickupFrom: midnight, pickupTo: new Date(midnight.getTime() + DAY - SECOND) });

    const response = await get(`from=${today}&to=${today}`).expect(200);

    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['content-disposition']).toBe(`attachment; filename="sales-${today}-${today}.csv"`);
    const text = response.body as string;
    expect(text.startsWith('﻿')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines).toContain(`${today};${await localTime(boughtAt)};Продаж;Круасан;2;47,50;95,00;так;ні`);
    expect(lines.filter((l) => l.includes(';Продаж;Круасан;1;47,50;47,50;ні;ні'))).toHaveLength(1);
    expect(lines).toContain(`${today};${await localTime(ended)};Не продано;Круасан;4;50,00;200,00;;ні`);
    expect(lines.filter((l) => l.includes(`;Не продано;"'=HYPERLINK(""x"")";2;10,00;20,00;;ні`))).toHaveLength(1);
    expect(text).not.toContain('Ще в продажу');
    expect(lines.at(-1)).toBe('');
    expect(lines).toHaveLength(6);
  });

  it('marks surprise lots in the 9th column «Сюрприз»: «так» only for them, formulas still escaped (TC-12.12, TC-12.13)', async () => {
    const now = Date.now();
    const midnight = await venueMidnight(t.pool, 'Europe/Kyiv');
    const ended = new Date(now - SECOND);
    const surprise = await insertLot(t.pool, { venueId, name: 'Сюрприз · =1+1', priceMinor: 13000, quantity: 1, pickupFrom: midnight, pickupTo: ended, surprise: { hint: '=1+1', valueMinor: 26000 } });
    await insertOrder(t.pool, { venueId, lotId: surprise, quantity: 2, unitPriceMinor: 13000, purchasedAt: new Date(now - 5 * 60 * SECOND) });
    const plain = await insertLot(t.pool, { venueId, name: 'Круасан', priceMinor: 5000, quantity: 0, pickupFrom: midnight, pickupTo: ended });
    await insertOrder(t.pool, { venueId, lotId: plain, quantity: 1, unitPriceMinor: 5000, purchasedAt: new Date(now - 4 * 60 * SECOND) });

    const lines = ((await get(`from=${today}&to=${today}`).expect(200)).body as string).slice(1).split('\r\n').filter(Boolean);
    expect(lines[0]).toBe(HEADER);
    for (const line of lines) expect(line.split(';')).toHaveLength(9);
    expect(lines.filter((l) => l.includes(';Продаж;Сюрприз · =1+1;2;130,00;260,00;ні;так'))).toHaveLength(1);
    expect(lines.filter((l) => l.includes(';Не продано;Сюрприз · =1+1;1;130,00;130,00;;так'))).toHaveLength(1);
    expect(lines.filter((l) => l.includes(';Продаж;Круасан;1;50,00;50,00;ні;ні'))).toHaveLength(1);
  });

  it('gives only the header for a period without sales or write-offs, only for this venue', async () => {
    const other = await t.createVenue({ name: 'Інший' });
    const lot = await insertLot(t.pool, { venueId: other, quantity: 1, pickupFrom: new Date(Date.now() - DAY), pickupTo: new Date(Date.now() - SECOND) });
    await insertOrder(t.pool, { venueId: other, lotId: lot, quantity: 1, unitPriceMinor: 1000, purchasedAt: new Date(Date.now() - 60 * SECOND) });
    const text = (await get(`from=${today}&to=${today}`).expect(200)).body as string;
    expect(text).toBe(`\uFEFF${HEADER}\r\n`);
  });

  it('validates the period', async () => {
    await t.http().get('/v1/venue/analytics/export?from=2026-01-01&to=2026-02-01').set('Authorization', `Bearer ${adminToken}`).expect(400);
    await t.http().get('/v1/venue/analytics/export?from=2026-01-02&to=2026-01-01').set('Authorization', `Bearer ${adminToken}`).expect(400);
    await t.http().get('/v1/venue/analytics/export?from=2026-01-01').set('Authorization', `Bearer ${adminToken}`).expect(400);
  });

  it('is for the admin only', async () => {
    await t.http().get('/v1/venue/analytics/export?from=2026-01-01&to=2026-01-02').expect(401);
    await t.http().get('/v1/venue/analytics/export?from=2026-01-01&to=2026-01-02').set('Authorization', `Bearer ${cashierToken}`).expect(403);
  });
});
