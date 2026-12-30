/** Оператор платформи через сервер: `/v1/platform/*` (`docs/api/openapi.yaml`). */
import { PlatformError, type ApiKey, type CreatedApiKey, type PlatformService, type PlatformVenue, type PlatformVenueDetail } from '../platform';
import type { Staff } from '../staff';
import { ApiRequestError, type ApiClient } from './client';

const PLATFORM_CODES = ['LOGIN_TAKEN', 'VERSION_CONFLICT', 'API_KEY_LIMIT_REACHED', 'INVALID_IMAGE', 'IMAGE_TOO_LARGE', 'LAST_ACTIVE_ADMIN'] as const;

function toPlatformError(e: unknown): PlatformError {
  if (e instanceof ApiRequestError) {
    const known = PLATFORM_CODES.find((code) => code === e.code);
    if (known) return new PlatformError(known);
    if (e.status === 400) return new PlatformError('VALIDATION');
    if (e.status === 403) return new PlatformError('FORBIDDEN');
    if (e.status === 404) return new PlatformError('NOT_FOUND');
  }
  return new PlatformError('NETWORK');
}

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw toPlatformError(e);
  }
}

const venuePath = (id: string) => `/v1/platform/venues/${encodeURIComponent(id)}`;

export function createApiPlatformService(client: ApiClient): PlatformService {
  return {
    listVenues: () => call(async () => (await client.get<{ items: PlatformVenue[] }>('/v1/platform/venues')).items),
    getVenue: (id) => call(() => client.get<PlatformVenueDetail>(venuePath(id))),
    createVenue: ({ admin, ...venue }) => call(() => client.request<PlatformVenueDetail>('POST', '/v1/platform/venues', { ...venue, admin })),
    updateVenue: (id, version, changes) => call(() => client.request<PlatformVenueDetail>('PATCH', venuePath(id), { version, ...changes })),
    setVenuePhoto: (id, photo) =>
      call(() => {
        const form = new FormData();
        // React Native приймає файл як { uri, name, type }; на сервері лишається лише очищена копія.
        form.append('image', { uri: photo.uri, name: 'venue.jpg', type: photo.mimeType } as unknown as Blob);
        return client.request<PlatformVenueDetail>('PUT', `${venuePath(id)}/photo`, form);
      }),
    setSuspended: (id, suspended) => call(() => client.request<PlatformVenueDetail>('POST', `${venuePath(id)}/${suspended ? 'suspend' : 'resume'}`)),
    addAdmin: (venueId, admin) => call(() => client.request<Staff>('POST', `${venuePath(venueId)}/admins`, admin)),
    resetAdminPassword: (venueId, adminId, password) =>
      call(async () => {
        await client.request<unknown>('POST', `${venuePath(venueId)}/admins/${encodeURIComponent(adminId)}/password`, { password });
      }),
    setAdminActive: (venueId, adminId, active) =>
      call(() => client.request<Staff>('PATCH', `${venuePath(venueId)}/admins/${encodeURIComponent(adminId)}`, { is_active: active })),
    listApiKeys: () => call(async () => (await client.get<{ items: ApiKey[] }>('/v1/platform/api-keys')).items),
    createApiKey: (name) => call(() => client.request<CreatedApiKey>('POST', '/v1/platform/api-keys', { name })),
    revokeApiKey: (id) => call(() => client.request<ApiKey>('POST', `/v1/platform/api-keys/${encodeURIComponent(id)}/revoke`)),
    async photoSource(venue) {
      if (!venue.photo_url) return null;
      try {
        return await client.authorized(venue.photo_url);
      } catch {
        return null;
      }
    },
  };
}
