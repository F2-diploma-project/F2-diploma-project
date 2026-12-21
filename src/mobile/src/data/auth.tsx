import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type StaffRole = 'cashier' | 'admin';

/** Хто увійшов: працівник закладу чи оператор платформи (не належить жодному закладу). */
export type SessionRole = StaffRole | 'operator';

/** Сесія. Роль береться з JWT після `POST /v1/auth/login`. */
export interface StaffSession {
  role: SessionRole;
  login: string;
}

/** Помилки входу — коди з `docs/api/openapi.yaml`. */
export type AuthErrorCode = 'INVALID_CREDENTIALS' | 'ACCOUNT_LOCKED' | 'TOO_MANY_REQUESTS' | 'NETWORK';

export class AuthError extends Error {
  constructor(public readonly code: AuthErrorCode, public readonly lockedUntil?: string) {
    super(code);
  }
}

export interface AuthService {
  login(login: string, password: string): Promise<StaffSession>;
  /** Збережений вхід після перезапуску застосунку (null — треба увійти). */
  restore?(): Promise<StaffSession | null>;
  /** Вихід: стирає ключі входу. */
  logout?(): Promise<void>;
  /** Сервер більше не приймає ключі (напр. сесію відкликано) — повернути на вхід. */
  onSessionExpired?(listener: () => void): () => void;
}

/** Обмеження з `LoginRequest`: логін 3–100 символів `[A-Za-z0-9._-]`, пароль 12–128 символів. */
export const LOGIN_PATTERN = /^[A-Za-z0-9._-]{3,100}$/;
export const PASSWORD_MIN = 12;

interface AuthContextValue {
  session: StaffSession | null;
  /** false, поки застосунок перевіряє збережений вхід. */
  ready: boolean;
  signIn: (session: StaffSession) => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, initialSession = null, service }: { children: ReactNode; initialSession?: StaffSession | null; service?: AuthService }) {
  const [session, setSession] = useState<StaffSession | null>(initialSession);
  const [ready, setReady] = useState(!service?.restore);

  useEffect(() => {
    if (!service?.restore) return;
    let active = true;
    service
      .restore()
      .catch(() => null)
      .then((restored) => {
        if (!active) return;
        if (restored) setSession(restored);
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, [service]);

  useEffect(() => service?.onSessionExpired?.(() => setSession(null)), [service]);

  const signOut = useCallback(() => {
    setSession(null);
    void service?.logout?.().catch(() => undefined);
  }, [service]);

  const value = useMemo<AuthContextValue>(() => ({ session, ready, signIn: setSession, signOut }), [session, ready, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth потрібно викликати всередині AuthProvider');
  return ctx;
}
