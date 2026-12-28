import { Image, Platform } from 'react-native';
import { ApiRequestError, createApiClient, type FetchFn } from '../api/client';
import { createApiRecognitionService } from '../api/recognition';
import { createMemoryStorage } from '../api/storage';
import { tokenPair } from '../__fixtures__/fakeApi';

const BASE = 'http://api.test';
const JOBS = '/v1/venue/recognition-jobs';

interface Seen { path: string; method: string; headers: Record<string, string>; body: unknown }

/** Імітація сервера: вхід, потім черги відповідей на маршрути розпізнавання; тіло запису зберігається як є (щоб бачити FormData). */
function setup(routes: Record<string, { status: number; body?: unknown }[]>, readFile = jest.fn(async (_uri: string) => new Uint8Array([0xff, 0xd8, 0xff]))) {
  const seen: Seen[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const path = String(input).replace(BASE, '');
    const method = init?.method ?? 'GET';
    seen.push({ path, method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
    if (path === '/v1/auth/login') return { ok: true, status: 200, json: async () => tokenPair(1) } as Response;
    const queue = routes[`${method} ${path}`];
    if (!queue) throw new TypeError('Network request failed');
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    return { ok: reply.status < 300, status: reply.status, json: async () => reply.body } as Response;
  };
  const client = createApiClient({ baseUrl: BASE, storage: createMemoryStorage(), fetchFn, timeoutMs: 50 });
  return { seen, readFile, service: createApiRecognitionService(client, { readFile }), login: () => client.login('a', 'b') };
}

/** Файл у формі — частина з `name`, `type` і `bytes()`: її приймає `fetch` з Expo (а `{ uri }` — ні). */
interface FilePart { name: string; type: string; bytes: () => Promise<Uint8Array> }
let appended: { field: string; file: FilePart }[] = [];
beforeEach(() => {
  appended = [];
  const original = FormData.prototype.append;
  jest.spyOn(FormData.prototype, 'append').mockImplementation(function (this: FormData, field: string, value: unknown) {
    appended.push({ field, file: value as FilePart });
    return original.call(this, field, 'x' as unknown as Blob);
  });
});
afterEach(() => jest.restoreAllMocks());

const photo = { uri: 'file:///shot.jpg', mimeType: 'image/jpeg', fileSize: 10 };
const uploadError = async (p: Promise<unknown>) => (await p.then(() => null, (e: unknown) => e)) as ApiRequestError;

describe('сервіс розпізнавання поверх API', () => {
  it('POST multipart з полем image, без JSON content-type, із ключем', async () => {
    const t = setup({ [`POST ${JOBS}`]: [{ status: 202, body: { job_id: 'job-1', status: 'queued' } }] });
    await t.login();
    await expect(t.service.createJob(photo)).resolves.toEqual({ job_id: 'job-1' });
    const call = t.seen.find((c) => c.path === JOBS)!;
    expect(call.method).toBe('POST');
    expect(call.body).toBeInstanceOf(FormData);
    expect(appended).toEqual([{ field: 'image', file: expect.objectContaining({ name: 'photo.jpg', type: 'image/jpeg' }) }]);
    // Без `uri`: fetch з Expo SDK 58 відкидає таку частину («Unsupported FormDataPart implementation»).
    expect(appended[0].file).not.toHaveProperty('uri');
    expect(await appended[0].file.bytes()).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(t.readFile).toHaveBeenCalledWith('file:///shot.jpg');
    expect(call.headers['Content-Type']).toBeUndefined();
    expect(call.headers.Authorization).toBe('Bearer access-1');
  });

  it('веб-перегляд: файл — справжній Blob з іменем (браузер не знає частини з bytes() і шле «[object Object]»)', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    const args: unknown[][] = [];
    (FormData.prototype.append as jest.Mock).mockImplementation((...a: unknown[]) => void args.push(a));
    try {
      const t = setup({ [`POST ${JOBS}`]: [{ status: 202, body: { job_id: 'job-1', status: 'queued' } }] });
      await t.login();
      await t.service.createJob({ uri: 'blob:http://localhost/shot', mimeType: 'image/png', fileSize: 3 });
      expect(args).toHaveLength(1);
      const [field, file, name] = args[0] as [string, Blob, string];
      expect([field, name]).toEqual(['image', 'photo.png']);
      expect(file).toBeInstanceOf(Blob);
      expect([file.type, file.size]).toEqual(['image/png', 3]);
      expect(t.readFile).toHaveBeenCalledWith('blob:http://localhost/shot');
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });

  it('число (вбудоване тестове фото) → адреса від Image.resolveAssetSource', async () => {
    const spy = jest.spyOn(Image, 'resolveAssetSource').mockReturnValue({ uri: 'http://localhost/croissant.jpg', width: 1, height: 1, scale: 1 });
    const t = setup({ [`POST ${JOBS}`]: [{ status: 202, body: { job_id: 'job-1', status: 'queued' } }] });
    await t.login();
    await t.service.createJob({ uri: 7, mimeType: 'image/jpeg', fileSize: null });
    expect(spy).toHaveBeenCalledWith(7);
    await appended[0].file.bytes();
    expect(t.readFile).toHaveBeenCalledWith('http://localhost/croissant.jpg');
  });

  it('photoOf бере фото з пам’яті; невідоме завдання — null', async () => {
    const t = setup({ [`POST ${JOBS}`]: [{ status: 202, body: { job_id: 'job-1', status: 'queued' } }] });
    await t.login();
    await t.service.createJob(photo);
    expect(t.service.photoOf('job-1')).toBe('file:///shot.jpg');
    expect(t.service.photoOf('other')).toBeNull();
  });

  it.each([
    ['400 → INVALID_IMAGE', 400, { code: 'INVALID_IMAGE', message: 'x' }, 'INVALID_IMAGE'],
    ['413 → IMAGE_TOO_LARGE', 413, { code: 'IMAGE_TOO_LARGE', message: 'x' }, 'IMAGE_TOO_LARGE'],
    ['503 → NETWORK', 503, { code: 'SERVICE_UNAVAILABLE', message: 'x' }, 'NETWORK'],
    ['429 → TOO_MANY_REQUESTS', 429, { code: 'RATE_LIMITED', message: 'x' }, 'TOO_MANY_REQUESTS'],
  ])('%s, без опитування', async (_n, status, body, code) => {
    const t = setup({ [`POST ${JOBS}`]: [{ status, body }] });
    await t.login();
    const err = await uploadError(t.service.createJob(photo));
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err.code).toBe(code);
    expect(t.seen.filter((c) => c.method === 'GET')).toHaveLength(0);
  });

  it('немає зв’язку → NETWORK', async () => {
    const t = setup({});
    await t.login();
    expect((await uploadError(t.service.createJob(photo))).code).toBe('NETWORK');
  });

  it('повторний createJob дає новий job_id', async () => {
    const t = setup({ [`POST ${JOBS}`]: [{ status: 202, body: { job_id: 'job-1' } }, { status: 202, body: { job_id: 'job-2' } }] });
    await t.login();
    const first = await t.service.createJob(photo);
    const second = await t.service.createJob(photo);
    expect(second.job_id).not.toBe(first.job_id);
  });

  it('getJob читає завдання за id', async () => {
    const job = { id: 'job-1', status: 'processing', attempts: 1, error_code: null, items: [], created_at: 'x', finished_at: null };
    const t = setup({ [`GET ${JOBS}/job-1`]: [{ status: 200, body: job }] });
    await t.login();
    await expect(t.service.getJob('job-1')).resolves.toEqual(job);
  });

  it('review надсилає decision і base_price_minor', async () => {
    const item = { id: 'i1', position: 1, name: 'Суп', quantity: 2, confidence: 0.5, review_status: 'accepted', lot_id: 'l1', menu_item_id: null };
    const t = setup({ [`POST ${JOBS}/job-1/items/i1/review`]: [{ status: 200, body: item }] });
    await t.login();
    await expect(t.service.review('job-1', 'i1', 'accept', { name: 'Суп', quantity: 2, base_price_minor: 4500 })).resolves.toEqual(item);
    const call = t.seen.find((c) => c.path.endsWith('/review'))!;
    expect(JSON.parse(call.body as string)).toEqual({ decision: 'accept', name: 'Суп', quantity: 2, base_price_minor: 4500 });
    expect(call.headers['Content-Type']).toBe('application/json');
  });
});
