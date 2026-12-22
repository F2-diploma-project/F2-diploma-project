import { Pool, PoolClient } from 'pg';
import type { EncryptedToken } from './token-cipher';

type Db = Pool | PoolClient;

export type PosImportKind = 'menu' | 'stock' | 'webhook';
export type PosImportTrigger = 'connect' | 'schedule' | 'manual' | 'webhook';
/** Error codes the import journal may hold: a fixed list, so no provider text reaches the database. */
export type PosImportErrorCode = 'token_rejected' | 'pos_unavailable' | 'internal_error';

/** A POS connection without its token. */
export interface PosConnectionRecord {
  venueId: string;
  provider: string;
  account: string;
  status: string;
  /** Venue local time, `HH:MM`. */
  importTime: string | null;
  pickupFrom: string | null;
  pickupTo: string | null;
  publishImmediately: boolean;
  lastErrorCode: string | null;
  lastErrorAt: Date | null;
  lastSuccessAt: Date | null;
  lastFailedRunId: string | null;
  lastWarningRunId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PosConnectionSecret {
  provider: string;
  account: string;
  token: EncryptedToken;
  tokenKeyId: number;
}

interface ConnectionRow {
  venue_id: string;
  provider: string;
  account: string;
  status: string;
  import_time: string | null;
  pickup_from: string | null;
  pickup_to: string | null;
  publish_immediately: boolean;
  last_error_code: string | null;
  last_error_at: Date | null;
  last_success_at: Date | null;
  last_failed_run_id: string | null;
  last_warning_run_id: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

function toConnection(row: ConnectionRow): PosConnectionRecord {
  return {
    venueId: row.venue_id,
    provider: row.provider,
    account: row.account,
    status: row.status,
    importTime: row.import_time,
    pickupFrom: row.pickup_from,
    pickupTo: row.pickup_to,
    publishImmediately: row.publish_immediately,
    lastErrorCode: row.last_error_code,
    lastErrorAt: row.last_error_at,
    lastSuccessAt: row.last_success_at,
    lastFailedRunId: row.last_failed_run_id,
    lastWarningRunId: row.last_warning_run_id,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// The token columns are never part of this list: what is read here can go to a response.
const CONNECTION_COLUMNS = `venue_id, provider, account, status,
  to_char(import_time, 'HH24:MI') AS import_time, to_char(pickup_from, 'HH24:MI') AS pickup_from,
  to_char(pickup_to, 'HH24:MI') AS pickup_to, publish_immediately, last_error_code, last_error_at, last_success_at,
  last_failed_run_id, last_warning_run_id, version, created_at, updated_at`;

// Fixed SQL text: queries never receive interpolated strings (design doc, section 2.8).
const UPSERT_CONNECTION = `INSERT INTO pos_connections
         (venue_id, provider, account, token_ciphertext, token_nonce, token_tag, token_key_id, status)
       VALUES ($1, 'poster', $2, $3, $4, $5, $6, 'connected')
       ON CONFLICT (venue_id) DO UPDATE
         SET account = EXCLUDED.account, token_ciphertext = EXCLUDED.token_ciphertext, token_nonce = EXCLUDED.token_nonce,
             token_tag = EXCLUDED.token_tag, token_key_id = EXCLUDED.token_key_id, status = 'connected',
             last_error_code = NULL, last_error_at = NULL,
             version = pos_connections.version + 1, updated_at = clock_timestamp()
       RETURNING ${CONNECTION_COLUMNS}`;

/** SQL of the POS integration (the only writer of pos_connections and pos_import_runs). */
export const posRepository = {
  async findConnection(db: Db, venueId: string): Promise<PosConnectionRecord | null> {
    const result = await db.query<ConnectionRow>(`SELECT ${CONNECTION_COLUMNS} FROM pos_connections WHERE venue_id = $1`, [venueId]);
    const row = result.rows[0];
    return row ? toConnection(row) : null;
  },

  async upsertConnection(
    db: Db,
    venueId: string,
    account: string,
    token: EncryptedToken,
    tokenKeyId: number,
  ): Promise<PosConnectionRecord> {
    const result = await db.query<ConnectionRow>(UPSERT_CONNECTION, [
      venueId,
      account,
      token.ciphertext,
      token.nonce,
      token.tag,
      tokenKeyId,
    ]);
    const row = result.rows[0];
    if (!row) throw new Error('POS connection was not saved');
    return toConnection(row);
  },

  /** The encrypted token, for the worker only. */
  async findConnectionSecret(db: Db, venueId: string): Promise<PosConnectionSecret | null> {
    const result = await db.query<{
      provider: string;
      account: string;
      token_ciphertext: Buffer;
      token_nonce: Buffer;
      token_tag: Buffer;
      token_key_id: number;
    }>(
      `SELECT provider, account, token_ciphertext, token_nonce, token_tag, token_key_id FROM pos_connections WHERE venue_id = $1`,
      [venueId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      provider: row.provider,
      account: row.account,
      token: { ciphertext: row.token_ciphertext, nonce: row.token_nonce, tag: row.token_tag },
      tokenKeyId: row.token_key_id,
    };
  },

  /**
   * A new queued run; null when the key was already used or the venue already has an active import
   * (the partial unique index), so a repeat never queues a second import.
   */
  async insertRun(
    db: Db,
    venueId: string,
    kind: PosImportKind,
    trigger: PosImportTrigger,
    idempotencyKey: string,
  ): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING RETURNING id`,
      [venueId, kind, trigger, idempotencyKey],
    );
    return result.rows[0]?.id ?? null;
  },

  /** Moves a queued (or retried running) run to running; null when it is gone or already finished. */
  async startRun(db: Db, runId: string): Promise<{ venueId: string; kind: PosImportKind } | null> {
    const result = await db.query<{ venue_id: string; kind: PosImportKind }>(
      `UPDATE pos_import_runs SET status = 'running', started_at = clock_timestamp()
       WHERE id = $1 AND status IN ('queued', 'running') RETURNING venue_id, kind`,
      [runId],
    );
    const row = result.rows[0];
    return row ? { venueId: row.venue_id, kind: row.kind } : null;
  },

  async succeedRun(db: Db, runId: string, counts: { created: number; updated: number; skipped: number }): Promise<void> {
    await db.query(
      `UPDATE pos_import_runs SET status = 'succeeded', created = $2, updated = $3, skipped = $4, finished_at = clock_timestamp()
       WHERE id = $1`,
      [runId, counts.created, counts.updated, counts.skipped],
    );
  },

  /** A run with nothing to do (the venue is no longer connected). */
  async skipRun(db: Db, runId: string): Promise<void> {
    await db.query(`UPDATE pos_import_runs SET status = 'skipped', finished_at = clock_timestamp() WHERE id = $1`, [runId]);
  },

  /** Fails an unfinished run; null when the run was already finished or is gone. */
  async failRun(db: Db, runId: string, code: PosImportErrorCode): Promise<string | null> {
    const result = await db.query<{ venue_id: string }>(
      `UPDATE pos_import_runs SET status = 'failed', error_code = $2, finished_at = clock_timestamp()
       WHERE id = $1 AND status IN ('queued', 'running') RETURNING venue_id`,
      [runId, code],
    );
    return result.rows[0]?.venue_id ?? null;
  },

  async markConnectionSucceeded(db: Db, venueId: string): Promise<void> {
    await db.query(
      `UPDATE pos_connections SET status = 'connected', last_success_at = clock_timestamp(), last_error_code = NULL,
                                  last_error_at = NULL, updated_at = clock_timestamp()
       WHERE venue_id = $1`,
      [venueId],
    );
  },

  async markConnectionFailed(db: Db, venueId: string, runId: string, code: PosImportErrorCode): Promise<void> {
    await db.query(
      `UPDATE pos_connections
       SET status = CASE WHEN $3 = 'token_rejected' THEN 'error'::pos_connection_status ELSE status END,
           last_error_code = $3, last_error_at = clock_timestamp(), last_failed_run_id = $2, updated_at = clock_timestamp()
       WHERE venue_id = $1`,
      [venueId, runId, code],
    );
  },
};
