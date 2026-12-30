import { Pool, PoolClient } from 'pg';
import type { EncryptedToken } from '../common/secret-cipher';

type Db = Pool | PoolClient;

export type PosImportKind = 'menu' | 'stock' | 'webhook';
export type PosImportTrigger = 'connect' | 'schedule' | 'manual' | 'webhook';
/** Error codes the import journal may hold: a fixed list, so no provider text reaches the database. */
export type PosImportErrorCode = 'token_rejected' | 'pos_unavailable' | 'internal_error';

/**
 * Warnings of a succeeded run: the pickup window of the day had already passed, so no lots were made; or a stock
 * webhook reported less than the unredeemed orders of the lot (discrepancy).
 */
export type PosImportWarningCode = 'pickup_window_passed' | 'discrepancy';

/** What a stock webhook run carries: only the parsed fields of Poster's `data`. */
export interface PosStockWebhookPayload {
  /** Poster stock key: the ingredient id of goods (a dish or an ingredient matches no menu item). */
  elementId: string;
  /** Poster leftover after the change, whole pieces (rounded down). */
  valueAbsolute: number;
}

function toStockPayload(value: unknown): PosStockWebhookPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const { element_id: elementId, value_absolute: valueAbsolute } = value as Record<string, unknown>;
  if (typeof elementId !== 'string' || typeof valueAbsolute !== 'number' || !Number.isSafeInteger(valueAbsolute)) return null;
  return { elementId, valueAbsolute };
}

export interface PosRunCounts {
  created: number;
  updated: number;
  skipped: number;
  floorApplied?: number;
}

/** Defaults of the pickup window (as in the migration). */
const DEFAULT_PICKUP_FROM = '21:30';
const DEFAULT_PICKUP_TO = '22:30';

/** What a stock import reads from the connection and the venue. */
export interface PosImportSettings {
  /** Venue local time, `HH:MM`. */
  pickupFrom: string;
  pickupTo: string;
  publishImmediately: boolean;
  timezone: string;
}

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

export interface PosSettingsPatch {
  importTime?: string;
  pickupFrom?: string;
  pickupTo?: string;
  publishImmediately?: boolean;
}

/** A run of the import journal, as the API shows it. */
export interface PosImportRunRecord {
  id: string;
  kind: PosImportKind;
  trigger: PosImportTrigger;
  status: string;
  created: number;
  updated: number;
  skipped: number;
  floorApplied: number;
  errorCode: string | null;
  warningCode: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** The daily import of a connected venue: its local time and the venue timezone. */
export interface PosScheduleRecord {
  venueId: string;
  importTime: string | null;
  timezone: string;
}

/** The journal shows this many newest runs. */
export const JOURNAL_LIMIT = 20;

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

  /** The current account of the venue, with the row locked until the end of the caller's transaction. */
  async lockAccount(db: Db, venueId: string): Promise<string | null> {
    const result = await db.query<{ account: string }>(`SELECT account FROM pos_connections WHERE venue_id = $1 FOR UPDATE`, [
      venueId,
    ]);
    return result.rows[0]?.account ?? null;
  },

  /** True when the account is connected to another venue (one account = one venue). */
  async isAccountTakenElsewhere(db: Db, venueId: string, account: string): Promise<boolean> {
    const result = await db.query(
      `SELECT 1 FROM pos_connections WHERE provider = 'poster' AND account = $2 AND venue_id <> $1`,
      [venueId, account],
    );
    return (result.rowCount ?? 0) > 0;
  },

  /** Changes only the given settings; null when the venue is not connected. */
  async updateSettings(db: Db, venueId: string, patch: PosSettingsPatch): Promise<PosConnectionRecord | null> {
    const result = await db.query<ConnectionRow>(
      `UPDATE pos_connections
       SET import_time = COALESCE($2::time, import_time), pickup_from = COALESCE($3::time, pickup_from),
           pickup_to = COALESCE($4::time, pickup_to), publish_immediately = COALESCE($5::boolean, publish_immediately),
           version = version + 1, updated_at = clock_timestamp()
       WHERE venue_id = $1
       RETURNING ${CONNECTION_COLUMNS}`,
      [venueId, patch.importTime ?? null, patch.pickupFrom ?? null, patch.pickupTo ?? null, patch.publishImmediately ?? null],
    );
    const row = result.rows[0];
    return row ? toConnection(row) : null;
  },

  /** Deletes the connection with its token; false when the venue was not connected. */
  async deleteConnection(db: Db, venueId: string): Promise<boolean> {
    const result = await db.query(`DELETE FROM pos_connections WHERE venue_id = $1`, [venueId]);
    return (result.rowCount ?? 0) > 0;
  },

  /** Runs that have not started yet are skipped on a disconnect: there is nothing to import them with. */
  async skipQueuedRuns(db: Db, venueId: string): Promise<void> {
    await db.query(
      `UPDATE pos_import_runs SET status = 'skipped', finished_at = clock_timestamp() WHERE venue_id = $1 AND status = 'queued'`,
      [venueId],
    );
  },

  /** The daily import of one venue; null when it is not connected. */
  async findSchedule(db: Db, venueId: string): Promise<PosScheduleRecord | null> {
    const result = await db.query<{ venue_id: string; import_time: string | null; timezone: string }>(
      `SELECT c.venue_id, to_char(c.import_time, 'HH24:MI') AS import_time, v.timezone
       FROM pos_connections c JOIN venues v ON v.id = c.venue_id WHERE c.venue_id = $1`,
      [venueId],
    );
    const row = result.rows[0];
    return row ? { venueId: row.venue_id, importTime: row.import_time, timezone: row.timezone } : null;
  },

  /** The daily imports of all connected venues, for the maintenance pass. */
  async listSchedules(db: Db): Promise<PosScheduleRecord[]> {
    const result = await db.query<{ venue_id: string; import_time: string | null; timezone: string }>(
      `SELECT c.venue_id, to_char(c.import_time, 'HH24:MI') AS import_time, v.timezone
       FROM pos_connections c JOIN venues v ON v.id = c.venue_id`,
    );
    return result.rows.map((row) => ({ venueId: row.venue_id, importTime: row.import_time, timezone: row.timezone }));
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

  /**
   * A new queued run of a connected venue; null when the venue is not connected, the key was already used or the
   * venue already has an active import.
   */
  async insertRunIfConnected(
    db: Db,
    venueId: string,
    kind: PosImportKind,
    trigger: PosImportTrigger,
    idempotencyKey: string,
  ): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key)
       SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM pos_connections WHERE venue_id = $1)
       ON CONFLICT DO NOTHING RETURNING id`,
      [venueId, kind, trigger, idempotencyKey],
    );
    return result.rows[0]?.id ?? null;
  },

  /**
   * The run of the daily scheduler: one per venue local day of `now` (`schedule:<YYYY-MM-DD>`); null when the venue is not
   * connected, the day already has a run or another import is active.
   */
  async insertScheduledRun(db: Db, venueId: string, now: Date): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key)
       SELECT c.venue_id, 'stock', 'schedule', 'schedule:' || to_char(($2::timestamptz AT TIME ZONE v.timezone)::date, 'YYYY-MM-DD')
       FROM pos_connections c JOIN venues v ON v.id = c.venue_id WHERE c.venue_id = $1
       ON CONFLICT DO NOTHING RETURNING id`,
      [venueId, now],
    );
    return result.rows[0]?.id ?? null;
  },

  /** The venue connected to this Poster account, if any (one account = one venue). */
  async findVenueByPosterAccount(db: Db, account: string): Promise<string | null> {
    const result = await db.query<{ venue_id: string }>(
      `SELECT venue_id FROM pos_connections WHERE provider = 'poster' AND account = $1`,
      [account],
    );
    return result.rows[0]?.venue_id ?? null;
  },

  /**
   * A queued stock webhook run of a connected venue; null when the venue is no longer connected or the same delivery
   * was already recorded (the idempotency key).
   */
  async insertWebhookRun(db: Db, venueId: string, idempotencyKey: string, payload: PosStockWebhookPayload): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO pos_import_runs (venue_id, kind, trigger, idempotency_key, payload)
       SELECT $1, 'webhook', 'webhook', $2, $3::jsonb WHERE EXISTS (SELECT 1 FROM pos_connections WHERE venue_id = $1)
       ON CONFLICT DO NOTHING RETURNING id`,
      [venueId, idempotencyKey, JSON.stringify({ element_id: payload.elementId, value_absolute: payload.valueAbsolute })],
    );
    return result.rows[0]?.id ?? null;
  },

  /** The parsed data of a stock webhook run; null when the run has none (or it is not readable). */
  async findWebhookPayload(db: Db, runId: string): Promise<PosStockWebhookPayload | null> {
    const result = await db.query<{ payload: unknown }>(`SELECT payload FROM pos_import_runs WHERE id = $1`, [runId]);
    return toStockPayload(result.rows[0]?.payload);
  },

  /** The venue's import that is queued or running (webhooks aside), if any. */
  async findActiveRun(db: Db, venueId: string): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `SELECT id FROM pos_import_runs WHERE venue_id = $1 AND status IN ('queued', 'running') AND kind <> 'webhook' LIMIT 1`,
      [venueId],
    );
    return result.rows[0]?.id ?? null;
  },

  /** Removes a run that never reached the queue (Redis was unavailable), so no queued row is left behind. */
  async deleteQueuedRun(db: Db, runId: string): Promise<void> {
    await db.query(`DELETE FROM pos_import_runs WHERE id = $1 AND status = 'queued'`, [runId]);
  },

  /** The newest runs of the venue's journal. */
  async listRuns(db: Db, venueId: string, limit = JOURNAL_LIMIT): Promise<PosImportRunRecord[]> {
    const result = await db.query<{
      id: string;
      kind: PosImportKind;
      trigger: PosImportTrigger;
      status: string;
      created: number;
      updated: number;
      skipped: number;
      floor_applied: number;
      error_code: string | null;
      warning_code: string | null;
      created_at: Date;
      started_at: Date | null;
      finished_at: Date | null;
    }>(
      `SELECT id, kind, trigger, status, created, updated, skipped, floor_applied, error_code, warning_code,
              created_at, started_at, finished_at
       FROM pos_import_runs WHERE venue_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [venueId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      trigger: row.trigger,
      status: row.status,
      created: row.created,
      updated: row.updated,
      skipped: row.skipped,
      floorApplied: row.floor_applied,
      errorCode: row.error_code,
      warningCode: row.warning_code,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    }));
  },

  /** Queued runs older than `before`: their job may be lost (Redis was unavailable). */
  async staleQueuedRuns(db: Db, before: Date): Promise<{ id: string; venueId: string }[]> {
    const result = await db.query<{ id: string; venue_id: string }>(
      `SELECT id, venue_id FROM pos_import_runs WHERE status = 'queued' AND created_at < $1 ORDER BY created_at LIMIT 100`,
      [before],
    );
    return result.rows.map((row) => ({ id: row.id, venueId: row.venue_id }));
  },

  /** Running runs started before `before`: candidates for a stuck run left without a job. */
  async staleRunningRuns(db: Db, before: Date): Promise<{ id: string; venueId: string }[]> {
    const result = await db.query<{ id: string; venue_id: string }>(
      `SELECT id, venue_id FROM pos_import_runs WHERE status = 'running' AND started_at < $1 ORDER BY started_at LIMIT 100`,
      [before],
    );
    return result.rows.map((row) => ({ id: row.id, venueId: row.venue_id }));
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

  async succeedRun(db: Db, runId: string, counts: PosRunCounts, warningCode: PosImportWarningCode | null = null): Promise<void> {
    await db.query(
      `UPDATE pos_import_runs SET status = 'succeeded', created = $2, updated = $3, skipped = $4, floor_applied = $5,
                                  warning_code = $6, finished_at = clock_timestamp()
       WHERE id = $1`,
      [runId, counts.created, counts.updated, counts.skipped, counts.floorApplied ?? 0, warningCode],
    );
  },

  /**
   * The connection settings a stock import needs, with the row share-locked until the end of the caller's
   * transaction: a disconnect waits for the import to commit, and an import after a disconnect finds nothing
   * and writes nothing.
   */
  async lockConnectionForImport(client: PoolClient, venueId: string): Promise<PosImportSettings | null> {
    const result = await client.query<{
      pickup_from: string | null;
      pickup_to: string | null;
      publish_immediately: boolean;
      timezone: string;
    }>(
      `SELECT to_char(c.pickup_from, 'HH24:MI') AS pickup_from, to_char(c.pickup_to, 'HH24:MI') AS pickup_to,
              c.publish_immediately, v.timezone
       FROM pos_connections c JOIN venues v ON v.id = c.venue_id WHERE c.venue_id = $1 FOR SHARE OF c`,
      [venueId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      pickupFrom: row.pickup_from ?? DEFAULT_PICKUP_FROM,
      pickupTo: row.pickup_to ?? DEFAULT_PICKUP_TO,
      publishImmediately: row.publish_immediately,
      timezone: row.timezone,
    };
  },

  /** Points the connection to the run whose warning the admin should see. */
  async markConnectionWarning(db: Db, venueId: string, runId: string): Promise<void> {
    await db.query(`UPDATE pos_connections SET last_warning_run_id = $2, updated_at = clock_timestamp() WHERE venue_id = $1`, [
      venueId,
      runId,
    ]);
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
