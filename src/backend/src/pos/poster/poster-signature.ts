import { createHash, timingSafeEqual } from 'node:crypto';

/** The fields of a Poster webhook that its signature covers, as they arrived (data is the raw JSON string). */
export interface PosterWebhookFields {
  account: string;
  object: string;
  object_id: string;
  action: string;
  /** Left out of the signed string when the delivery has no data. */
  data?: string;
  time: string;
  verify: string;
}

const MD5_HEX = /^[0-9a-f]{32}$/i;

/**
 * Checks `verify = md5(account;object;object_id;action;[data;]time;secret)` of a Poster webhook in constant time.
 * Never throws: a malformed verify is simply not valid.
 */
export function verifyPosterSignature(fields: PosterWebhookFields, secret: string): boolean {
  if (!MD5_HEX.test(fields.verify)) return false;
  const parts = [fields.account, fields.object, fields.object_id, fields.action];
  if (fields.data !== undefined) parts.push(fields.data);
  parts.push(fields.time, secret);
  const expected = createHash('md5').update(parts.join(';'), 'utf8').digest();
  const given = Buffer.from(fields.verify, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
