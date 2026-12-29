import { Pool, PoolClient } from 'pg';
import { CURRENT_TOKEN_KEY_ID, SecretCipher } from '../common/secret-cipher';
import type { FiscalProviderName } from '../config/env';
import type { FiscalErrorCode } from './fiscal-error-codes';
import type { FiscalCredentials, FiscalProviderReceipt, FiscalReceiptLine } from './fiscal-provider.port';

type Db = Pool | PoolClient;

export type FiscalReceiptKind = 'sale' | 'refund';
export type FiscalReceiptStatus = 'pending' | 'sending' | 'issued' | 'failed' | 'cancelled';

export interface ConnectionSeed {
  venueId: string;
  provider: FiscalProviderName;
  licenseKey: string;
  pinCode: string;
  enabled: boolean;
}

/** The venue's cash register without its keys. */
export interface FiscalConnection {
  venueId: string;
  provider: FiscalProviderName;
  enabled: boolean;
  status: 'connected' | 'error';
  lastErrorCode: FiscalErrorCode | null;
  version: number;
  connectedAt: Date;
}

/** A receipt the Worker has claimed: its line, and the venue it is issued for. */
export interface ClaimedReceipt {
  id: string;
  venueId: string;
  orderId: string;
  kind: FiscalReceiptKind;
  relatedReceiptId: string | null;
  attempts: number;
  submittedAt: Date | null;
  line: FiscalReceiptLine;
}

export interface ReceiptStateRow {
  id: string;
  order_id: string;
  kind: FiscalReceiptKind;
  status: FiscalReceiptStatus;
  fiscal_code: string | null;
  issued_at: Date | null;
  error_code: FiscalErrorCode | null;
}

export interface PendingSaleSeed {
  venueId: string;
  orderId: string;
  line: FiscalReceiptLine;
}

interface ConnectionRow {
  venue_id: string;
  provider: FiscalProviderName;
  enabled: boolean;
  status: 'connected' | 'error';
  last_error_code: FiscalErrorCode | null;
  version: number;
  connected_at: Date;
}

interface SecretRow {
  license_key_ciphertext: Buffer;
  license_key_nonce: Buffer;
  license_key_tag: Buffer;
  pin_ciphertext: Buffer;
  pin_nonce: Buffer;
  pin_tag: Buffer;
  key_id: number;
  version: number;
}

interface ClaimedRow {
  id: string;
  venue_id: string;
  order_id: string;
  kind: FiscalReceiptKind;
  related_receipt_id: string | null;
  attempts: number;
  submitted_at: Date | null;
  item_code: string;
  item_name: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
}

const CONNECTION_COLUMNS = 'venue_id, provider, enabled, status, last_error_code, version, connected_at';

function toConnection(row: ConnectionRow): FiscalConnection {
  return {
    venueId: row.venue_id,
    provider: row.provider,
    enabled: row.enabled,
    status: row.status,
    lastErrorCode: row.last_error_code,
    version: row.version,
    connectedAt: row.connected_at,
  };
}

/** Additional authenticated data of a key: the venue and the field, so a ciphertext cannot be moved between them. */
export function secretAad(venueId: string, field: 'license_key' | 'pin'): string {
  return `${venueId}:${field}`;
}

/** The only code that reads or writes fiscal_connections and fiscal_receipts (architecture review D1). */
export const fiscalRepository = {
  /** Creates or replaces the venue's cash register; every save raises version (a cached session becomes stale). */
  async saveConnection(db: Db, cipher: SecretCipher, seed: ConnectionSeed): Promise<void> {
    const key = cipher.encrypt(seed.licenseKey, secretAad(seed.venueId, 'license_key'));
    const pin = cipher.encrypt(seed.pinCode, secretAad(seed.venueId, 'pin'));
    await db.query(
      `INSERT INTO fiscal_connections (venue_id, provider, license_key_ciphertext, license_key_nonce, license_key_tag,
                                       pin_ciphertext, pin_nonce, pin_tag, key_id, enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (venue_id) DO UPDATE SET
         provider = EXCLUDED.provider,
         license_key_ciphertext = EXCLUDED.license_key_ciphertext, license_key_nonce = EXCLUDED.license_key_nonce,
         license_key_tag = EXCLUDED.license_key_tag, pin_ciphertext = EXCLUDED.pin_ciphertext,
         pin_nonce = EXCLUDED.pin_nonce, pin_tag = EXCLUDED.pin_tag, key_id = EXCLUDED.key_id,
         enabled = EXCLUDED.enabled, status = 'connected', last_error_code = NULL, last_error_at = NULL,
         version = fiscal_connections.version + 1, connected_at = clock_timestamp(), updated_at = clock_timestamp()`,
      [
        seed.venueId,
        seed.provider,
        key.ciphertext,
        key.nonce,
        key.tag,
        pin.ciphertext,
        pin.nonce,
        pin.tag,
        CURRENT_TOKEN_KEY_ID,
        seed.enabled,
      ],
    );
  },

  async findConnection(db: Db, venueId: string, lock: '' | 'FOR SHARE' = ''): Promise<FiscalConnection | null> {
    const result = await db.query<ConnectionRow>(
      `SELECT ${CONNECTION_COLUMNS} FROM fiscal_connections WHERE venue_id = $1 ${lock}`,
      [venueId],
    );
    const row = result.rows[0];
    return row ? toConnection(row) : null;
  },

  async setEnabled(db: Db, venueId: string, enabled: boolean): Promise<boolean> {
    const result = await db.query(
      `UPDATE fiscal_connections SET enabled = $2, updated_at = clock_timestamp() WHERE venue_id = $1`,
      [venueId, enabled],
    );
    return (result.rowCount ?? 0) > 0;
  },

  async deleteConnection(db: Db, venueId: string): Promise<void> {
    await db.query('DELETE FROM fiscal_connections WHERE venue_id = $1', [venueId]);
  },

  /** The venue's receipts still waiting for the Worker fail with `code`; one already being sent is left to it. */
  async failWaitingOfVenue(db: Db, venueId: string, code: FiscalErrorCode): Promise<number> {
    const result = await db.query(
      `UPDATE fiscal_receipts SET status = 'failed', error_code = $2, updated_at = clock_timestamp()
       WHERE venue_id = $1 AND status = 'pending'`,
      [venueId, code],
    );
    return result.rowCount ?? 0;
  },

  /** The decrypted keys of the venue's cash register and the version they belong to; null without a connection. */
  async readCredentials(
    db: Db,
    cipher: SecretCipher,
    venueId: string,
  ): Promise<{ credentials: FiscalCredentials; version: number } | null> {
    const result = await db.query<SecretRow>(
      `SELECT license_key_ciphertext, license_key_nonce, license_key_tag, pin_ciphertext, pin_nonce, pin_tag, key_id, version
       FROM fiscal_connections WHERE venue_id = $1`,
      [venueId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const licenseKey = cipher.decrypt(
      { ciphertext: row.license_key_ciphertext, nonce: row.license_key_nonce, tag: row.license_key_tag },
      secretAad(venueId, 'license_key'),
      row.key_id,
    );
    const pinCode = cipher.decrypt(
      { ciphertext: row.pin_ciphertext, nonce: row.pin_nonce, tag: row.pin_tag },
      secretAad(venueId, 'pin'),
      row.key_id,
    );
    return { credentials: { licenseKey, pinCode }, version: row.version };
  },

  /** A pending sale receipt of the order; a repeat for the same order does nothing. Returns the new receipt id. */
  async insertPendingSale(db: Db, seed: PendingSaleSeed): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO fiscal_receipts (venue_id, order_id, kind, item_code, item_name, quantity, unit_price_minor, total_minor)
       VALUES ($1, $2, 'sale', $3, $4, $5, $6, $7)
       ON CONFLICT (order_id, kind) DO NOTHING
       RETURNING id`,
      [
        seed.venueId,
        seed.orderId,
        seed.line.code,
        seed.line.name,
        seed.line.quantity,
        seed.line.unitPriceMinor,
        seed.line.totalMinor,
      ],
    );
    return result.rows[0]?.id ?? null;
  },

  async pendingIdsOfOrder(db: Db, orderId: string): Promise<string[]> {
    const result = await db.query<{ id: string }>(
      `SELECT id FROM fiscal_receipts WHERE order_id = $1 AND status = 'pending' ORDER BY created_at`,
      [orderId],
    );
    return result.rows.map((row) => row.id);
  },

  /** pending → sending in one UPDATE (one Worker wins); counts the attempt. Null if the receipt is not pending. */
  async claim(db: Db, receiptId: string, maxAttempts: number): Promise<ClaimedReceipt | null> {
    const result = await db.query<ClaimedRow>(
      `UPDATE fiscal_receipts
       SET status = 'sending', attempts = attempts + 1, claimed_at = clock_timestamp(), updated_at = clock_timestamp()
       WHERE id = $1 AND status = 'pending' AND attempts < $2
       RETURNING id, venue_id, order_id, kind, related_receipt_id, attempts, submitted_at, item_code, item_name,
                 quantity, unit_price_minor, total_minor`,
      [receiptId, maxAttempts],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      venueId: row.venue_id,
      orderId: row.order_id,
      kind: row.kind,
      relatedReceiptId: row.related_receipt_id,
      attempts: row.attempts,
      submittedAt: row.submitted_at,
      line: {
        code: row.item_code,
        name: row.item_name,
        quantity: row.quantity,
        unitPriceMinor: row.unit_price_minor,
        totalMinor: row.total_minor,
      },
    };
  },

  /** Recorded before the receipt is sent: from now on it may exist at the provider, so it is looked up first. */
  async markSubmitted(db: Db, receiptId: string): Promise<void> {
    await db.query(
      `UPDATE fiscal_receipts SET submitted_at = COALESCE(submitted_at, clock_timestamp()), updated_at = clock_timestamp()
       WHERE id = $1`,
      [receiptId],
    );
  },

  async markIssued(db: Db, receiptId: string, receipt: FiscalProviderReceipt): Promise<boolean> {
    const result = await db.query(
      `UPDATE fiscal_receipts
       SET status = 'issued', fiscal_code = $2, serial = $3, tax_url = $4, is_test = $5,
           issued_at = COALESCE($6, clock_timestamp()), error_code = NULL, updated_at = clock_timestamp()
       WHERE id = $1 AND status = 'sending'`,
      [receiptId, receipt.fiscalCode, receipt.serial, receipt.taxUrl, receipt.isTest, receipt.fiscalDate],
    );
    return (result.rowCount ?? 0) > 0;
  },

  /** Status of the receipt's order; the fiscal module reads the orders table, never its repository. */
  async orderStatus(db: Db, orderId: string, lock: '' | 'FOR SHARE' = ''): Promise<string | null> {
    const result = await db.query<{ status: string }>(`SELECT status::text AS status FROM orders WHERE order_id = $1 ${lock}`, [orderId]);
    return result.rows[0]?.status ?? null;
  },

  /** The order's sale receipt, locked for the refund transaction (lock order: orders row, then receipt). */
  async saleOfOrderForUpdate(db: Db, orderId: string): Promise<{ id: string; status: FiscalReceiptStatus; submittedAt: Date | null } | null> {
    const result = await db.query<{ id: string; status: FiscalReceiptStatus; submitted_at: Date | null }>(
      `SELECT id, status, submitted_at FROM fiscal_receipts WHERE order_id = $1 AND kind = 'sale' FOR UPDATE`,
      [orderId],
    );
    const row = result.rows[0];
    return row ? { id: row.id, status: row.status, submittedAt: row.submitted_at } : null;
  },

  /** A sale receipt that may be at the provider goes back to pending with fresh attempts, only to be looked up (U1). */
  async recheckSale(db: Db, receiptId: string): Promise<void> {
    await db.query(
      `UPDATE fiscal_receipts SET status = 'pending', attempts = 0, error_code = NULL, claimed_at = NULL, updated_at = clock_timestamp()
       WHERE id = $1 AND status IN ('pending', 'failed')`,
      [receiptId],
    );
  },

  /** A refund receipt that cannot be issued now (receipts off or no cash register): visible as failed, retryable. */
  async insertFailedRefund(db: Db, saleReceiptId: string, code: FiscalErrorCode): Promise<void> {
    await db.query(
      `INSERT INTO fiscal_receipts (venue_id, order_id, kind, related_receipt_id, status, error_code, item_code, item_name,
                                    quantity, unit_price_minor, total_minor)
       SELECT venue_id, order_id, 'refund', id, 'failed', $2, item_code, item_name, quantity, unit_price_minor, total_minor
       FROM fiscal_receipts WHERE id = $1 AND kind = 'sale' AND status = 'issued'
       ON CONFLICT (order_id, kind) DO NOTHING`,
      [saleReceiptId, code],
    );
  },

  /** A pending refund receipt for an issued sale receipt; a repeat does nothing. Returns the new receipt id. */
  async insertPendingRefund(db: Db, saleReceiptId: string): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `INSERT INTO fiscal_receipts (venue_id, order_id, kind, related_receipt_id, item_code, item_name, quantity,
                                    unit_price_minor, total_minor)
       SELECT venue_id, order_id, 'refund', id, item_code, item_name, quantity, unit_price_minor, total_minor
       FROM fiscal_receipts WHERE id = $1 AND kind = 'sale' AND status = 'issued'
       ON CONFLICT (order_id, kind) DO NOTHING
       RETURNING id`,
      [saleReceiptId],
    );
    return result.rows[0]?.id ?? null;
  },

  /** A sale receipt that never reached the tax service, of an order refunded meanwhile (U1). */
  async markCancelled(db: Db, receiptId: string): Promise<void> {
    await db.query(
      `UPDATE fiscal_receipts SET status = 'cancelled', claimed_at = NULL, error_code = NULL, updated_at = clock_timestamp()
       WHERE id = $1 AND status IN ('pending', 'sending', 'failed')`,
      [receiptId],
    );
  },

  /** The provider refused the stored keys: the admin has to connect the cash register again. */
  async markConnectionError(db: Db, venueId: string, code: FiscalErrorCode): Promise<void> {
    await db.query(
      `UPDATE fiscal_connections SET status = 'error', last_error_code = $2, updated_at = clock_timestamp() WHERE venue_id = $1`,
      [venueId, code],
    );
  },

  /**
   * Maintenance pass (FR-FIS-07): with the module off every waiting receipt fails as `disabled`; otherwise a
   * receipt stuck in `sending` for 5 minutes goes back to `pending` (or fails when its attempts are spent) and the
   * ids of `pending` receipts older than a minute are returned to be queued again. `cancelled` is never touched.
   */
  async sweep(db: Db, moduleEnabled: boolean, maxAttempts: number): Promise<string[]> {
    if (!moduleEnabled) {
      await db.query(
        `UPDATE fiscal_receipts SET status = 'failed', error_code = 'disabled', claimed_at = NULL, updated_at = clock_timestamp()
         WHERE status IN ('pending', 'sending')`,
      );
      return [];
    }
    await db.query(
      `UPDATE fiscal_receipts
       SET status = CASE WHEN attempts >= $1 THEN 'failed'::fiscal_receipt_status ELSE 'pending'::fiscal_receipt_status END,
           error_code = CASE WHEN attempts >= $1 THEN 'provider_unavailable' ELSE NULL END,
           claimed_at = NULL, updated_at = clock_timestamp()
       WHERE status = 'sending' AND claimed_at < clock_timestamp() - interval '5 minutes'`,
      [maxAttempts],
    );
    await db.query(
      `UPDATE fiscal_receipts SET status = 'failed', error_code = 'provider_unavailable', updated_at = clock_timestamp()
       WHERE status = 'pending' AND attempts >= $1`,
      [maxAttempts],
    );
    const result = await db.query<{ id: string }>(
      `SELECT id FROM fiscal_receipts
       WHERE status = 'pending' AND (created_at < clock_timestamp() - interval '60 seconds' OR updated_at < clock_timestamp() - interval '60 seconds')
       ORDER BY created_at LIMIT 500`,
    );
    return result.rows.map((row) => row.id);
  },

  /** Sale and refund receipts of the venue's orders, for the staff views. */
  async receiptsOfOrders(db: Db, venueId: string, orderIds: readonly string[]): Promise<ReceiptStateRow[]> {
    if (orderIds.length === 0) return [];
    const result = await db.query<ReceiptStateRow>(
      `SELECT id, order_id, kind, status, fiscal_code, issued_at, error_code
       FROM fiscal_receipts WHERE venue_id = $1 AND order_id = ANY($2::uuid[])`,
      [venueId, orderIds],
    );
    return result.rows;
  },

  /**
   * «Спробувати ще раз» (UC-6): a failed receipt of the order goes back to pending with fresh attempts, in one
   * UPDATE, so two clicks at once queue it once. Both rows when the sale and the refund receipt failed; empty when
   * the order has no failed receipt.
   */
  async retryFailed(db: Db, venueId: string, orderId: string): Promise<string[]> {
    const result = await db.query<{ id: string }>(
      `UPDATE fiscal_receipts
       SET status = 'pending', attempts = 0, error_code = NULL, claimed_at = NULL, updated_at = clock_timestamp()
       WHERE venue_id = $1 AND order_id = $2 AND status = 'failed'
       RETURNING id`,
      [venueId, orderId],
    );
    return result.rows.map((row) => row.id);
  },

  async orderOfVenueExists(db: Db, venueId: string, orderId: string): Promise<boolean> {
    const result = await db.query('SELECT 1 FROM orders WHERE venue_id = $1 AND order_id = $2', [venueId, orderId]);
    return (result.rowCount ?? 0) > 0;
  },

  /** sending → pending: the next attempt claims it again. */
  async release(db: Db, receiptId: string): Promise<void> {
    await db.query(
      `UPDATE fiscal_receipts SET status = 'pending', claimed_at = NULL, updated_at = clock_timestamp()
       WHERE id = $1 AND status = 'sending'`,
      [receiptId],
    );
  },

  async markFailed(db: Db, receiptId: string, code: FiscalErrorCode): Promise<void> {
    await db.query(
      `UPDATE fiscal_receipts SET status = 'failed', error_code = $2, claimed_at = NULL, updated_at = clock_timestamp()
       WHERE id = $1 AND status IN ('pending', 'sending')`,
      [receiptId, code],
    );
  },
};
