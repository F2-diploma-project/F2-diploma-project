import type { FiscalProviderName } from '../config/env';

/** The module's settings from the environment; tests replace them to switch the module off. */
export const FISCAL_SETTINGS = Symbol('FISCAL_SETTINGS');
/** AES-256-GCM cipher of cash register keys (its own key, FISCAL_KEY_ENCRYPTION_KEY); null while the module is off. */
export const FISCAL_CIPHER = Symbol('FISCAL_CIPHER');
/** The ПРРО adapter (Checkbox or the fake). */
export const FISCAL_PROVIDER = Symbol('FISCAL_PROVIDER');
/** The producer side of the `fiscal-receipts` queue. */
export const FISCAL_QUEUE = Symbol('FISCAL_QUEUE');

export interface FiscalSettings {
  enabled: boolean;
  provider: FiscalProviderName;
  checkboxApiUrl: string;
}
