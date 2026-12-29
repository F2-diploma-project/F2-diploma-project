/** Мережа закладів через сервер (PRD 7): власник — `/v1/network/*`, оператор — `/v1/platform/networks/*`. */
import type { SalesJournal } from '../analytics';
import type { ClosingDiscount } from '../closingDiscount';
import {
  NetworkError,
  type FreeVenue,
  type NetworkDetail,
  type NetworkListItem,
  type NetworkOwner,
  type NetworkService,
  type NetworkSummary,
  type OperatorNetworkService,
  type OwnerNetwork,
} from '../network';
import { ApiRequestError, type ApiClient } from './client';

const KNOWN = ['VENUE_IN_OTHER_NETWORK', 'LOGIN_TAKEN', 'VERSION_CONFLICT'] as const;

function toNetworkError(e: unknown): NetworkError {
  if (e instanceof ApiRequestError) {
    const known = KNOWN.find((code) => code === e.code);
    if (known) return new NetworkError(known);
    if (e.status === 400) return new NetworkError('VALIDATION');
    if (e.status === 403) return new NetworkError('FORBIDDEN');
    if (e.status === 404) return new NetworkError('NOT_FOUND');
  }
  return new NetworkError('NETWORK');
}

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw toNetworkError(e);
  }
}

export function createApiNetworkService(client: ApiClient): NetworkService {
  return {
    network: () => call(() => client.get<OwnerNetwork>('/v1/network')),
    summary: (period) => call(() => client.get<NetworkSummary>(`/v1/network/analytics/summary?${new URLSearchParams({ period }).toString()}`)),
    sales: ({ from, to, state, cursor, limit, venue_id }) => {
      const params = new URLSearchParams({ from, to });
      if (venue_id) params.set('venue_id', venue_id);
      if (state) params.set('state', state);
      if (cursor) params.set('cursor', cursor);
      if (limit) params.set('limit', String(limit));
      return call(() => client.get<SalesJournal>(`/v1/network/analytics/sales?${params.toString()}`));
    },
    exportCsv: (from, to) => call(() => client.getText(`/v1/network/analytics/export?${new URLSearchParams({ from, to }).toString()}`)),
    closingDiscounts: () => call(async () => (await client.get<{ items: { venue_id: string; rule: ClosingDiscount }[] }>('/v1/network/closing-discount')).items),
    copyClosingDiscount: (fromVenueId) =>
      call(() => client.request<{ updated_venues_count: number; rule: ClosingDiscount }>('POST', '/v1/network/closing-discount/copy', { from_venue_id: fromVenueId })),
  };
}

const networkPath = (id: string) => `/v1/platform/networks/${encodeURIComponent(id)}`;

export function createApiOperatorNetworkService(client: ApiClient): OperatorNetworkService {
  return {
    list: () => call(async () => (await client.get<{ items: NetworkListItem[] }>('/v1/platform/networks')).items),
    get: (id) => call(() => client.get<NetworkDetail>(networkPath(id))),
    create: (name) => call(() => client.request<NetworkDetail>('POST', '/v1/platform/networks', { name })),
    freeVenues: () =>
      call(async () => {
        const { items } = await client.get<{ items: (FreeVenue & { network_id: string | null })[] }>('/v1/platform/venues');
        return items.filter((venue) => venue.network_id === null).map(({ id, name, address }) => ({ id, name, address }));
      }),
    addVenue: (networkId, venueId) => call(() => client.request<NetworkDetail>('POST', `${networkPath(networkId)}/venues`, { venue_id: venueId })),
    removeVenue: (networkId, venueId) => call(() => client.request<NetworkDetail>('DELETE', `${networkPath(networkId)}/venues/${encodeURIComponent(venueId)}`)),
    addOwner: (networkId, owner) => call(() => client.request<NetworkOwner>('POST', `${networkPath(networkId)}/owners`, owner)),
    resetOwnerPassword: (networkId, ownerId, password) =>
      call(async () => {
        await client.request<null>('POST', `${networkPath(networkId)}/owners/${encodeURIComponent(ownerId)}/password`, { password });
      }),
    deactivateOwner: (networkId, ownerId) => call(() => client.request<NetworkOwner>('POST', `${networkPath(networkId)}/owners/${encodeURIComponent(ownerId)}/deactivate`)),
  };
}
