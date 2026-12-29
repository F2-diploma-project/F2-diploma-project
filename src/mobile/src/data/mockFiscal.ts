/** Заглушка фіскальних чеків для режиму без сервера: як фейковий провайдер бекенду, PIN 0000 Checkbox «відхиляє». */
import { FiscalError, type FiscalConnection, type FiscalService } from './fiscal';

const REJECTED_PIN = '0000';
const NOT_CONNECTED: FiscalConnection = { connected: false, provider: null, enabled: false, status: null, last_error_code: null, connected_at: null };

export function createMockFiscalService({ delayMs = 400 }: { delayMs?: number } = {}): FiscalService {
  let conn: FiscalConnection = NOT_CONNECTED;
  const wait = <T>(value: () => T): Promise<T> => new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(value());
      } catch (e) {
        reject(e as Error);
      }
    }, delayMs);
  });
  return {
    get: () => wait(() => conn),
    connect: ({ pin_code }) =>
      wait(() => {
        if (pin_code.trim() === REJECTED_PIN) throw new FiscalError('CREDENTIALS_REJECTED');
        conn = { connected: true, provider: 'fake', enabled: true, status: 'connected', last_error_code: null, connected_at: new Date().toISOString() };
        return conn;
      }),
    setEnabled: (enabled) =>
      wait(() => {
        if (!conn.connected) throw new FiscalError('MODULE_OFF');
        conn = { ...conn, enabled };
        return conn;
      }),
    disconnect: () =>
      wait(() => {
        conn = NOT_CONNECTED;
      }),
  };
}
