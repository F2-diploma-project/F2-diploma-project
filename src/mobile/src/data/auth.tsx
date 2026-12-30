import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { reportError } from './log';

export type StaffRole = 'cashier' | 'admin';

/**
 * Хто увійшов: працівник закладу, оператор платформи (не належить жодному закладу) чи власник мережі
 * в режимі «Усі точки» (`owner`). Власник у точці — `admin` з полем `owner`: працює як адміністратор точки.
 */
export type SessionRole = StaffRole | 'operator' | 'owner';

/** Точка, у якій працює власник мережі (PRD 7); null — «Усі точки». */
export interface OwnerMode {
  venueId: string | null;
  venueName?: string;
}

/** Сесія. Роль береться з JWT після `POST /v1/auth/login`. */
export interface StaffSession {
  role: SessionRole;
  login: string;
  /** Лише власник мережі. */
  owner?: OwnerMode;
}

/** Сесія власника для вибраної точки (чи «Усіх точок», venue null). */
export function ownerSession(login: string, venue: { id: string; name: string } | null): StaffSession {
  return venue ? { role: 'admin', login, owner: { venueId: venue.id, venueName: venue.name } } : { role: 'owner', login, owner: { venueId: null } };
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
  /** Власник мережі переходить у точку своєї мережі або в «Усі точки» (venue null). */
  switchVenue?(login: string, venue: { id: string; name: string } | null): Promise<StaffSession>;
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
  /** Лише для власника мережі; кидає помилку, якщо точка недоступна. */
  switchVenue: (venue: { id: string; name: string } | null) => Promise<void>;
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
    // Копію на телефоні вже стерто; якщо сервер не відповів, ключ входу спливе сам (7 днів).
    void service?.logout?.().catch((error: unknown) => reportError('auth.logout_failed', error));
  }, [service]);

  const switchVenue = useCallback(
    async (venue: { id: string; name: string } | null) => {
      if (!session?.owner) throw new Error('Перемикати точки може лише власник мережі');
      const next = service?.switchVenue ? await service.switchVenue(session.login, venue) : ownerSession(session.login, venue);
      setSession(next);
    },
    [service, session],
  );

  const value = useMemo<AuthContextValue>(() => ({ session, ready, signIn: setSession, signOut, switchVenue }), [session, ready, signOut, switchVenue]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth потрібно викликати всередині AuthProvider');
  return ctx;
}
