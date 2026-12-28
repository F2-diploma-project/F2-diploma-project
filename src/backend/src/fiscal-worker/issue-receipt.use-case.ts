import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { SecretCipher } from '../common/secret-cipher';
import { PG_POOL } from '../database/database.module';
import { FiscalProviderError } from '../fiscal/fiscal-error-codes';
import type { FiscalProvider, FiscalProviderReceipt } from '../fiscal/fiscal-provider.port';
import { type ClaimedReceipt, fiscalRepository } from '../fiscal/fiscal.repository';
import { FISCAL_CIPHER, FISCAL_PROVIDER, FISCAL_SETTINGS, type FiscalSettings } from '../fiscal/fiscal.tokens';

/**
 * Issues one receipt at the ПРРО (UC-4): claims it (pending → sending), signs the cashier in, makes sure a shift is
 * open, sends the receipt under our own id and records the fiscal code. A receipt that was already sent once is looked
 * up first, so a lost answer never makes a second fiscal receipt (architecture review D5).
 * Failures are FiscalProviderError with a fixed code; the consumer decides whether to try again.
 */
@Injectable()
export class IssueReceiptUseCase {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(FISCAL_SETTINGS) private readonly settings: FiscalSettings,
    @Inject(FISCAL_CIPHER) private readonly cipher: SecretCipher | null,
    @Inject(FISCAL_PROVIDER) private readonly provider: FiscalProvider,
  ) {}

  /** Returns the claimed receipt, or null when there was nothing to do (not pending any more). */
  async run(receiptId: string): Promise<ClaimedReceipt | null> {
    const receipt = await fiscalRepository.claim(this.pool, receiptId);
    if (!receipt) return null;
    if (!this.settings.enabled) throw new FiscalProviderError('disabled');
    const connection = await fiscalRepository.findConnection(this.pool, receipt.venueId);
    if (!connection) throw new FiscalProviderError('not_connected');
    if (!connection.enabled) throw new FiscalProviderError('disabled');
    if (!this.cipher) throw new FiscalProviderError('internal_error');
    const secrets = await fiscalRepository.readCredentials(this.pool, this.cipher, receipt.venueId);
    if (!secrets) throw new FiscalProviderError('not_connected');

    const session = await this.provider.signIn(secrets.credentials);
    const known = receipt.submittedAt === null ? null : await this.provider.getReceipt(session, receipt.id);
    if (known?.state === 'done') {
      await this.finish(receipt.id, known);
      return receipt;
    }
    await this.provider.ensureShift(session, secrets.credentials);
    await fiscalRepository.markSubmitted(this.pool, receipt.id);
    const issued = await this.provider.sell(session, {
      receiptId: receipt.id,
      line: receipt.line,
      ...(receipt.relatedReceiptId === null ? {} : { refundOf: receipt.relatedReceiptId }),
    });
    await this.finish(receipt.id, issued);
    return receipt;
  }

  private async finish(receiptId: string, issued: FiscalProviderReceipt): Promise<void> {
    if (issued.state !== 'done' || issued.fiscalCode === null) throw new FiscalProviderError('bad_response');
    await fiscalRepository.markIssued(this.pool, receiptId, issued);
  }
}
