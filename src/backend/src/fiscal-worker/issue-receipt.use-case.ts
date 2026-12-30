import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { SecretCipher } from '../common/secret-cipher';
import { PG_POOL } from '../database/database.module';
import { withTransaction } from '../database/transaction';
import { FiscalProviderError, FiscalSessionRejectedError } from '../fiscal/fiscal-error-codes';
import type { FiscalCredentials, FiscalProvider, FiscalProviderReceipt, FiscalSession } from '../fiscal/fiscal-provider.port';
import { FISCAL_ATTEMPTS } from '../fiscal/fiscal.queue';
import { type ClaimedReceipt, fiscalRepository } from '../fiscal/fiscal.repository';
import { FISCAL_CIPHER, FISCAL_PROVIDER, FISCAL_SETTINGS, type FiscalSettings } from '../fiscal/fiscal.tokens';
import { CashierSessionCache } from './cashier-session.cache';

export interface IssueOutcome {
  receipt: ClaimedReceipt;
  result: 'issued' | 'cancelled';
  /** A refund receipt created by this run (the order was refunded meanwhile): to be queued. */
  followUpId: string | null;
}

/**
 * Issues one receipt at the ПРРО (UC-4, D6): claims it (pending → sending, at most 5 attempts), signs the cashier in
 * through the session cache, opens a shift if needed (one at a time per venue), sends the receipt under our own id
 * and records the fiscal code. A receipt that may already be at the provider (`submitted_at`) is looked up first, so a
 * lost answer never makes a second fiscal receipt. The sale receipt of an order refunded meanwhile is only looked up
 * (U1): found → issued and a refund receipt follows; not found → cancelled.
 * Failures are FiscalProviderError with a fixed code; the consumer decides whether to try again.
 */
@Injectable()
export class IssueReceiptUseCase {
  private readonly sessions = new CashierSessionCache();
  private readonly shiftLocks = new Map<string, Promise<void>>();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
    @Inject(FISCAL_CIPHER) private readonly cipher: SecretCipher | null,
    @Inject(FISCAL_PROVIDER) private readonly provider: FiscalProvider,
  ) {}

  /** Null when there was nothing to do (not pending any more, or its attempts are spent). */
  async run(receiptId: string): Promise<IssueOutcome | null> {
    const receipt = await fiscalRepository.claim(this.pool, receiptId, FISCAL_ATTEMPTS);
    if (!receipt) return null;
    if (!this.settings.enabled) throw new FiscalProviderError('disabled');
    const connection = await fiscalRepository.findConnection(this.pool, receipt.venueId);
    if (!connection) throw new FiscalProviderError('not_connected');
    if (!connection.enabled) throw new FiscalProviderError('disabled');
    if (!this.cipher) throw new FiscalProviderError('internal_error');
    const secrets = await fiscalRepository.readCredentials(this.pool, this.cipher, receipt.venueId);
    if (!secrets) throw new FiscalProviderError('not_connected');
    const { credentials, version } = secrets;
    const withSession = <T>(work: (session: FiscalSession) => Promise<T>): Promise<T> =>
      this.withSession(receipt.venueId, version, credentials, work);

    const refunded = receipt.kind === 'sale' && (await fiscalRepository.orderStatus(this.pool, receipt.orderId)) === 'refunded';
    const known = receipt.submittedAt === null ? null : await withSession((session) => this.provider.getReceipt(session, receipt.id));
    if (known?.state === 'done') return this.finish(receipt, known);
    // Still processing at the provider: selling again could be refused as a duplicate, and cancelling a refunded
    // order's sale could leave a registered sale with no refund (security audit M1). Wait for the next attempt.
    if (known?.state === 'created') throw new FiscalProviderError('provider_unavailable');
    if (refunded) {
      await fiscalRepository.markCancelled(this.pool, receipt.id);
      return { receipt, result: 'cancelled', followUpId: null };
    }

    await this.openShift(receipt.venueId, () => withSession((session) => this.provider.ensureShift(session, credentials)));
    await fiscalRepository.markSubmitted(this.pool, receipt.id);
    const request = {
      receiptId: receipt.id,
      line: receipt.line,
      ...(receipt.relatedReceiptId === null ? {} : { refundOf: receipt.relatedReceiptId }),
    };
    const sell = (): Promise<FiscalProviderReceipt> => withSession((session) => this.provider.sell(session, request));
    let issued: FiscalProviderReceipt;
    try {
      issued = await sell();
    } catch (error) {
      if (!(error instanceof FiscalProviderError) || error.code !== 'shift_open_failed') throw error;
      await this.openShift(receipt.venueId, () => withSession((session) => this.provider.ensureShift(session, credentials)));
      issued = await sell();
    }
    return this.finish(receipt, issued);
  }

  /** One cached session; a refused token signs in again once (a second refusal is credentials_rejected). */
  private async withSession<T>(
    venueId: string,
    version: number,
    credentials: FiscalCredentials,
    work: (session: FiscalSession) => Promise<T>,
  ): Promise<T> {
    const signIn = (): Promise<FiscalSession> => this.provider.signIn(credentials);
    try {
      return await work(await this.sessions.get(venueId, version, signIn));
    } catch (error) {
      if (!(error instanceof FiscalSessionRejectedError)) throw error;
      this.sessions.invalidate(venueId);
      return work(await this.sessions.get(venueId, version, signIn));
    }
  }

  /** Shift opening of one venue runs one at a time: two receipts must not open two shifts. */
  private async openShift(venueId: string, open: () => Promise<void>): Promise<void> {
    const previous = this.shiftLocks.get(venueId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(open);
    this.shiftLocks.set(venueId, current);
    try {
      await current;
    } finally {
      if (this.shiftLocks.get(venueId) === current) this.shiftLocks.delete(venueId);
    }
  }

  /** Records the fiscal code; a sale of an order refunded by now gets its refund receipt in the same transaction. */
  private async finish(receipt: ClaimedReceipt, issued: FiscalProviderReceipt): Promise<IssueOutcome> {
    if (issued.state !== 'done' || issued.fiscalCode === null) throw new FiscalProviderError('bad_response');
    const followUpId = await withTransaction(this.pool, async (client) => {
      const status = await fiscalRepository.orderStatus(client, receipt.orderId, 'FOR SHARE');
      await fiscalRepository.markIssued(client, receipt.id, issued);
      return receipt.kind === 'sale' && status === 'refunded' ? fiscalRepository.insertPendingRefund(client, receipt.id) : null;
    });
    return { receipt, result: 'issued', followUpId };
  }
}
