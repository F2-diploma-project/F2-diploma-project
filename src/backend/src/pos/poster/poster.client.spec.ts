import { PosTokenRejectedError, PosUnavailableError } from '../pos-provider.port';
import { PosterClient } from './poster.client';

const TOKEN = '686d9d17e7b4a2f11f3e1f3a9c1c1ea0:9f2b7a4c51d3';
const BASE = 'http://poster.test/api';

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('PosterClient.fetchAccount (settings.getAllSettings → COMPANY_ID)', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  const urlOf = (call: number): URL => new URL(String((fetchMock.mock.calls[call] as unknown[])[0]));

  it('asks settings.getAllSettings with the token and returns the normalised account name', async () => {
    fetchMock.mockResolvedValue(reply(200, { response: { COMPANY_ID: ' Pekarnia-Zhito ', company_name: 'Пекарня Жито' } }));

    await expect(new PosterClient(BASE).fetchAccount(TOKEN)).resolves.toBe('pekarnia-zhito');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlOf(0).pathname).toBe('/api/settings.getAllSettings');
    expect(urlOf(0).searchParams.get('token')).toBe(TOKEN);
  });

  it('maps Poster error 11 to a rejected token', async () => {
    fetchMock.mockResolvedValue(reply(200, { error: { code: 11, message: 'Bad access token' } }));

    await expect(new PosterClient(BASE).fetchAccount(TOKEN)).rejects.toBeInstanceOf(PosTokenRejectedError);
  });

  it('maps 5xx and network errors to unavailable, never naming the URL or the token', async () => {
    fetchMock.mockResolvedValueOnce(reply(503, { error: { code: 503 } }));
    const http = await new PosterClient(BASE).fetchAccount(TOKEN).catch((e: unknown) => e);
    expect(http).toBeInstanceOf(PosUnavailableError);
    expect((http as PosUnavailableError).reason).toBe('http');

    fetchMock.mockRejectedValueOnce(new TypeError(`fetch failed ${BASE}/settings.getAllSettings?token=${TOKEN}`));
    const network = await new PosterClient(BASE).fetchAccount(TOKEN).catch((e: unknown) => e);
    expect(network).toBeInstanceOf(PosUnavailableError);
    expect((network as Error).message).not.toContain(TOKEN);
    expect((network as Error).message).not.toContain('poster.test');
  });

  it.each([
    ['no COMPANY_ID', { company_name: 'Кафе' }],
    ['an empty COMPANY_ID', { COMPANY_ID: '  ' }],
    ['a COMPANY_ID that is not an account name', { COMPANY_ID: 'bad name!' }],
    ['a non-object response', ['x']],
  ])('treats %s as a bad response', async (_name, response) => {
    fetchMock.mockResolvedValue(reply(200, { response }));

    const error = await new PosterClient(BASE).fetchAccount(TOKEN).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PosUnavailableError);
    expect((error as PosUnavailableError).reason).toBe('bad_response');
  });
});
