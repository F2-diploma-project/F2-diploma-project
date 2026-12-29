import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretCipher } from '../common/secret-cipher';
import type { FiscalEnv } from '../config/env';
import { CheckboxClient } from './checkbox/checkbox.client';
import { FakeFiscalProvider } from './fake/fake-fiscal.provider';
import type { FiscalProvider } from './fiscal-provider.port';
import { FISCAL_CIPHER, FISCAL_PROVIDER, FISCAL_SETTINGS, type FiscalSettings } from './fiscal.tokens';

export function createFiscalProvider(settings: FiscalSettings): FiscalProvider {
  return settings.provider === 'checkbox' ? new CheckboxClient(settings.checkboxApiUrl) : new FakeFiscalProvider();
}

/** Settings, cipher and provider: the same for the API and the Worker. */
export const fiscalCoreProviders: Provider[] = [
  {
    provide: FISCAL_SETTINGS,
    inject: [ConfigService],
    useFactory: (config: ConfigService<FiscalEnv, true>): FiscalSettings => ({
      enabled: config.get('FISCAL_RECEIPTS_ENABLED', { infer: true }),
      provider: config.get('FISCAL_PROVIDER', { infer: true }),
      checkboxApiUrl: config.get('CHECKBOX_API_URL', { infer: true }),
    }),
  },
  {
    provide: FISCAL_CIPHER,
    inject: [ConfigService],
    useFactory: (config: ConfigService<FiscalEnv, true>): SecretCipher | null => {
      const key = config.get('FISCAL_KEY_ENCRYPTION_KEY', { infer: true });
      return key === undefined ? null : SecretCipher.fromBase64(key);
    },
  },
  {
    provide: FISCAL_PROVIDER,
    inject: [FISCAL_SETTINGS],
    useFactory: createFiscalProvider,
  },
];
