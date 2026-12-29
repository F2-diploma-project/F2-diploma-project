/** The cash register keys of a venue, decrypted only for the time of a call. */
export interface FiscalCredentials {
  licenseKey: string;
  pinCode: string;
}

/** A signed-in cashier of the provider (Checkbox: a bearer token). Never stored outside the Worker's memory. */
export interface FiscalSession {
  accessToken: string;
  expiresAt: Date;
}

/** The one line of a receipt: a lot as it was sold. Prices in kopiykas. */
export interface FiscalReceiptLine {
  code: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
}

export interface FiscalSellRequest {
  /** Our receipt id; the provider stores the receipt under it, so a resend is recognised. */
  receiptId: string;
  line: FiscalReceiptLine;
  /** A refund receipt: the line is returned and the receipt refers to the sale receipt. */
  refundOf?: string;
}

/** A receipt as the provider reports it. `done` means it is fiscalised and has a fiscal code. */
export interface FiscalProviderReceipt {
  id: string;
  state: 'created' | 'done' | 'error';
  fiscalCode: string | null;
  serial: number | null;
  taxUrl: string | null;
  fiscalDate: Date | null;
  isTest: boolean;
}

/**
 * A software cash register (ПРРО) service. Failures are FiscalProviderError with a fixed code; nothing the provider
 * returned in an error leaves the adapter.
 */
export interface FiscalProvider {
  signIn(credentials: FiscalCredentials): Promise<FiscalSession>;
  /** Opens the cashier's shift if none is open; waits until it is open. */
  ensureShift(session: FiscalSession, credentials: FiscalCredentials): Promise<void>;
  sell(session: FiscalSession, request: FiscalSellRequest): Promise<FiscalProviderReceipt>;
  /** The receipt with our id, or null if the provider has none. */
  getReceipt(session: FiscalSession, receiptId: string): Promise<FiscalProviderReceipt | null>;
}
