import { randomUUID } from 'node:crypto';
import type { SecretCipher } from '../src/common/secret-cipher';
import type { PosMenuWriter } from '../src/pos/pos-menu-writer.port';
import type { PosProvider } from '../src/pos/pos-provider.port';
import { POS_MENU_WRITER, POS_PROVIDER, TOKEN_CIPHER } from '../src/pos/pos.tokens';
import { ImportMenuUseCase } from '../src/pos-worker/import-menu.use-case';
import { FakePoster, startFakePoster } from './support/fake-poster';
import { ACCOUNT, posClock, TOKEN, waitFor, runsOf, KYIV } from './support/pos-stock';
import { createTestApp, TestApp } from './support/test-app';
import { FAKE_POSTER_PORT } from './support/test-env';
import { createTestWorker, TestWorker } from './support/test-worker';

const URL_ = '/v1/venue/pos-connection';

describe('POS menu import that finishes after a disconnect', () => {
  let t: TestApp;
  let poster: FakePoster;
  let worker: TestWorker;
  let venueId: string;
  let adminToken: string;

  beforeAll(async () => {
    poster = await startFakePoster(FAKE_POSTER_PORT);
    t = await createTestApp();
    worker = await createTestWorker({ recognize: () => Promise.reject(new Error('Vision is not used by POS tests')) }, undefined, { posClock });
  });

  afterAll(async () => {
    await worker.close();
    await t.close();
    await poster.close();
  });

  beforeEach(async () => {
    await t.reset();
    poster.reset();
    poster.validTokens.add(TOKEN);
    venueId = await t.createVenue({ timezone: KYIV });
    await t.createStaff({ venueId, login: 'admin.maria', role: 'admin' });
    adminToken = (await t.login('admin.maria')).access_token;
    await t.http().put(URL_).set('Authorization', `Bearer ${adminToken}`).send({ account: ACCOUNT, token: TOKEN }).expect(200);
    await waitFor(async () => (await runsOf(t, venueId, 'menu')).find((r) => r.status === 'succeeded'), 'the connect menu import');
  });

  it('skips the run and leaves the released items manual (no POS items without a connection)', async () => {
    const posItems = async (): Promise<number> => {
      const r = await t.pool.query<{ count: string }>(`SELECT count(*) FROM menu_items WHERE venue_id = $1 AND source = 'pos'`, [venueId]);
      return Number(r.rows[0]?.count ?? 0);
    };
    expect(await posItems()).toBeGreaterThan(0);

    const run = await t.pool.query<{ id: string }>(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key, status, started_at)
       VALUES ($1, 'menu', 'manual', $2, 'running', clock_timestamp()) RETURNING id`,
      [venueId, `manual:${randomUUID()}`],
    );
    const runId = run.rows[0]?.id ?? '';
    const real = worker.context.get<PosProvider>(POS_PROVIDER, { strict: false });
    const provider: PosProvider = {
      fetchMenu: async (token) => {
        const menu = await real.fetchMenu(token);
        // The admin disconnects while the menu is on its way from Poster.
        await t.http().delete(URL_).set('Authorization', `Bearer ${adminToken}`).expect(204);
        return menu;
      },
      fetchAccount: (token) => real.fetchAccount(token),
      fetchLeftovers: (token) => real.fetchLeftovers(token),
    };
    const useCase = new ImportMenuUseCase(
      t.pool,
      provider,
      worker.context.get<SecretCipher>(TOKEN_CIPHER, { strict: false }),
      worker.context.get<PosMenuWriter>(POS_MENU_WRITER, { strict: false }),
    );
    await useCase.run(runId, venueId);

    const status = await t.pool.query<{ status: string }>('SELECT status::text AS status FROM pos_import_runs WHERE id = $1', [runId]);
    expect(status.rows[0]?.status).toBe('skipped');
    expect(await posItems()).toBe(0);
  });
});
