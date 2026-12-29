import type { FiscalSession } from '../fiscal/fiscal-provider.port';

/** A session this close to its expiry is not used: a receipt may take a few seconds. */
const EXPIRY_MARGIN_MS = 60 * 1000;

interface Entry {
  version: number;
  session: FiscalSession;
}

/**
 * Cashier sessions of the venues, in the Worker's memory only (D6): one sign-in serves receipts until the token is
 * near its `exp` or the venue replaced its keys (fiscal_connections.version). Never written anywhere.
 */
export class CashierSessionCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  async get(venueId: string, version: number, signIn: () => Promise<FiscalSession>): Promise<FiscalSession> {
    const entry = this.entries.get(venueId);
    if (entry && entry.version === version && entry.session.expiresAt.getTime() - EXPIRY_MARGIN_MS > this.now()) {
      return entry.session;
    }
    const session = await signIn();
    this.entries.set(venueId, { version, session });
    return session;
  }

  invalidate(venueId: string): void {
    this.entries.delete(venueId);
  }
}
