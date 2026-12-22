const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^lot-photos\/[0-9a-f-]{36}\/([0-9a-f-]{36})\.jpg$/;

/**
 * Storage key of a surprise lot photo, from two UUIDs only: no file name from the client ever reaches it.
 * Not under `venues/`, whose shop-window photos the bucket deletes after a day.
 */
export function lotPhotoKey(venueId: string, fileId: string): string {
  if (!UUID.test(venueId) || !UUID.test(fileId)) throw new Error('Photo key parts must be UUIDs');
  return `lot-photos/${venueId.toLowerCase()}/${fileId.toLowerCase()}.jpg`;
}

/** The file id inside a key; it is the `v` of the address, so a replaced photo gets a new address. */
export function photoFileId(key: string): string | null {
  return KEY.exec(key)?.[1] ?? null;
}

/** The staff address of the photo (needs the staff token), or null without one. */
export function staffLotPhotoUrl(lotId: string, photoKey: string | null): string | null {
  const fileId = photoKey === null ? null : photoFileId(photoKey);
  return fileId === null ? null : `/v1/venue/lots/${lotId}/photo?v=${fileId}`;
}

/**
 * The public address of a published surprise's photo, for the B2C module and buyers: our own host
 * (`PUBLIC_BASE_URL`), never a storage address or a signed link.
 */
export function publicLotPhotoUrl(baseUrl: string, lotId: string, photoKey: string | null): string | null {
  const fileId = photoKey === null ? null : photoFileId(photoKey);
  return fileId === null ? null : `${baseUrl}/v1/media/lots/${lotId}/${fileId}.jpg`;
}
