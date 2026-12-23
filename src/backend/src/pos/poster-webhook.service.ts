import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { ApiError } from '../common/api-error';
import { describeError } from '../common/describe-error';
import { Env } from '../config/env';
import { PG_POOL } from '../database/database.module';
import { PosterWebhookFields, verifyPosterSignature } from './poster/poster-signature';
import { PosImportQueue } from './pos.queue';
import { posRepository, PosStockWebhookPayload } from './pos.repository';
import { POS_IMPORT_QUEUE } from './pos.tokens';

const SIGNED_FIELDS = ['account', 'object', 'object_id', 'action', 'time', 'verify'] as const;
/** Longest accepted field; Poster's own values are far shorter. */
const MAX_FIELD_LENGTH = 256;
const MAX_DATA_LENGTH = 16_384;

/** The body as Poster sends it, or the reasons it is not one. */
function parseBody(body: unknown): PosterWebhookFields {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw ApiError.validation([{ field: 'body', issue: 'must be an object' }]);
  }
  const raw = body as Record<string, unknown>;
  const issues: { field: string; issue: string }[] = [];
  for (const field of SIGNED_FIELDS) {
    const value = raw[field];
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_FIELD_LENGTH) {
      issues.push({ field, issue: `must be a non-empty string of at most ${String(MAX_FIELD_LENGTH)} characters` });
    }
  }
  const data = raw.data;
  if (data !== undefined && (typeof data !== 'string' || data.length > MAX_DATA_LENGTH)) {
    issues.push({ field: 'data', issue: `must be a string of at most ${String(MAX_DATA_LENGTH)} characters` });
  }
  if (issues.length > 0) throw ApiError.validation(issues);
  return {
    account: raw.account as string,
    object: raw.object as string,
    object_id: raw.object_id as string,
    action: raw.action as string,
    data: data as string | undefined,
    time: raw.time as string,
    verify: raw.verify as string,
  };
}

/** Poster's `data` of a stock change: the stock key and the leftover after it; null when it is not readable. */
function parseStockData(data: string | undefined): PosStockWebhookPayload | null {
  if (data === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { element_id: elementId, value_absolute: valueAbsolute } = parsed as Record<string, unknown>;
  const element = typeof elementId === 'number' ? String(elementId) : elementId;
  const value = typeof valueAbsolute === 'string' && valueAbsolute.trim() !== '' ? Number(valueAbsolute) : valueAbsolute;
  if (typeof element !== 'string' || element.length === 0 || element.length > MAX_FIELD_LENGTH) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000) return null;
  return { elementId: element, valueAbsolute: Math.floor(value) };
}

/** One delivery = one key, whatever its order or repeats. */
function idempotencyKey(fields: PosterWebhookFields): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([fields.account, fields.object, fields.object_id, fields.action, fields.data ?? null, fields.time]))
    .digest('hex');
  return `webhook:${digest}`;
}

/**
 * Poster webhooks (UC-7): checked by the application secret, deduplicated, recorded as a `webhook` run and queued for
 * the Worker. Anything signed is answered 200, so Poster does not retry what will never be applied. Neither the
 * secret, nor the body, nor the signature is logged.
 */
@Injectable()
export class PosterWebhookService {
  private readonly logger = new Logger('PosWebhook');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(POS_IMPORT_QUEUE) private readonly queue: PosImportQueue,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  async receive(body: unknown): Promise<void> {
    const secret = this.config.get('POSTER_APPLICATION_SECRET', { infer: true });
    if (secret === undefined || secret === '') throw ApiError.notFound();

    const fields = parseBody(body);
    if (!verifyPosterSignature(fields, secret)) {
      this.logger.warn(JSON.stringify({ event: 'pos.webhook.bad_signature', account: fields.account, object: fields.object }));
      throw ApiError.unauthorized();
    }
    if (fields.object !== 'stock') return;

    const payload = parseStockData(fields.data);
    if (payload === null) {
      this.logger.warn(JSON.stringify({ event: 'pos.webhook.bad_data', account: fields.account }));
      return;
    }
    const venueId = await posRepository.findVenueByPosterAccount(this.pool, fields.account);
    if (venueId === null) {
      this.logger.warn(JSON.stringify({ event: 'pos.webhook.unknown_account', account: fields.account }));
      return;
    }
    const runId = await posRepository.insertWebhookRun(this.pool, venueId, idempotencyKey(fields), payload);
    if (runId === null) return; // a repeated delivery, or the venue was disconnected meanwhile
    try {
      await this.queue.enqueue({ runId, venueId });
    } catch (error) {
      // The run stays queued in the database; pos-maintenance enqueues it later.
      this.logger.warn(JSON.stringify({ event: 'pos.enqueue_failed', run_id: runId, error: describeError(error) }));
    }
  }
}
