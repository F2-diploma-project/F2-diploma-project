import { lotPhotoKey, photoFileId, publicLotPhotoUrl, staffLotPhotoUrl } from './lot-photo-url';

const VENUE = '0193a0c2-0000-7000-8000-000000000001';
const LOT = '0193a0c2-0000-7000-8000-000000000002';
const FILE = '0193a0c2-0000-7000-8000-000000000003';

describe('lot photo keys and addresses', () => {
  it('builds the key from UUIDs only, outside the daily-expiring venues/ prefix (TC-15.17)', () => {
    expect(lotPhotoKey(VENUE, FILE)).toBe(`lot-photos/${VENUE}/${FILE}.jpg`);
    expect(() => lotPhotoKey(VENUE, '../../etc/passwd')).toThrow();
    expect(() => lotPhotoKey('x', FILE)).toThrow();
  });

  it('gives the staff address with the file id as version, or null without a photo', () => {
    expect(staffLotPhotoUrl(LOT, lotPhotoKey(VENUE, FILE))).toBe(`/v1/venue/lots/${LOT}/photo?v=${FILE}`);
    expect(staffLotPhotoUrl(LOT, null)).toBeNull();
    expect(photoFileId(lotPhotoKey(VENUE, FILE))).toBe(FILE);
  });

  it('gives the public address on our own host, or null without a photo (TC-15.20)', () => {
    expect(publicLotPhotoUrl('https://api.example.org', LOT, lotPhotoKey(VENUE, FILE))).toBe(
      `https://api.example.org/v1/media/lots/${LOT}/${FILE}.jpg`,
    );
    expect(publicLotPhotoUrl('https://api.example.org', LOT, null)).toBeNull();
  });
});
