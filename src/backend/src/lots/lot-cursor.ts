import { ApiError } from '../common/api-error';
import { LotPosition } from './lots.repository';

const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Feed cursor: the position plus the request it continues, so a page chain is one consistent snapshot. */
export interface FeedCursor {
  position: LotPosition;
  since: string | null;
  serverTime: string;
}

function encode(payload: Record<string, string | null>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function invalidCursor(): ApiError {
  return ApiError.validation([{ field: 'cursor', issue: 'cursor is invalid' }]);
}

function decode(cursor: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalidCursor();
    return parsed as Record<string, unknown>;
  } catch {
    throw invalidCursor();
  }
}

function readTime(value: unknown): string {
  if (typeof value !== 'string' || !UTC_TIME.test(value) || Number.isNaN(Date.parse(value))) throw invalidCursor();
  return value;
}

function readPosition(payload: Record<string, unknown>): LotPosition {
  const id = payload.i;
  if (typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
  return { at: readTime(payload.a), id };
}

export function encodeVenueCursor(position: LotPosition): string {
  return encode({ a: position.at, i: position.id });
}

export function decodeVenueCursor(cursor: string): LotPosition {
  return readPosition(decode(cursor));
}

export function encodeFeedCursor(cursor: FeedCursor): string {
  return encode({ a: cursor.position.at, i: cursor.position.id, s: cursor.since, t: cursor.serverTime });
}

export function decodeFeedCursor(cursor: string): FeedCursor {
  const payload = decode(cursor);
  return {
    position: readPosition(payload),
    since: payload.s === null ? null : readTime(payload.s),
    serverTime: readTime(payload.t),
  };
}
