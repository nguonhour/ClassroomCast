import type { StaffLoginRequest, StaffUser } from '@classroomcast/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  fetchCurrentStaff,
  loginStaff,
  logoutStaff,
  type LoginStaffResult,
} from './auth-api';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  status: AuthStatus;
  user: StaffUser | null;
  sessionExpired: boolean;
  login: (credentials: StaffLoginRequest) => Promise<LoginStaffResult>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  markSessionExpired: () => void;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Holds staff authentication state across the entire web app.
 * On first load, calls GET /api/auth/me using the HttpOnly cookie to restore
 * an active staff session (never stores tokens in localStorage).
 */
export function AuthProvider({ children }: AuthProviderProps) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<StaffUser | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  const refreshSession = useCallback(async () => {
    const result = await fetchCurrentStaff();
    if (result.status === 'authenticated') {
      setUser(result.user);
      setStatus('authenticated');
      setSessionExpired(false);
    } else {
      setUser(null);
      setStatus('unauthenticated');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      const result = await fetchCurrentStaff();
      if (cancelled) return;
      if (result.status === 'authenticated') {
        setUser(result.user);
        setStatus('authenticated');
      } else {
        setUser(null);
        setStatus('unauthenticated');
      }
    }

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    async (credentials: StaffLoginRequest): Promise<LoginStaffResult> => {
      const result = await loginStaff(credentials);
      if (result.status === 'ok') {
        setUser(result.user);
        setStatus('authenticated');
        setSessionExpired(false);
      }
      return result;
    },
    [],
  );

  const logout = useCallback(async () => {
    await logoutStaff();
    setUser(null);
    setStatus('unauthenticated');
    setSessionExpired(false);
  }, []);

  const markSessionExpired = useCallback(() => {
    setUser(null);
    setStatus('unauthenticated');
    setSessionExpired(true);
  }, []);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      sessionExpired,
      login,
      logout,
      refreshSession,
      markSessionExpired,
      clearSessionExpired,
    }),
    [
      status,
      user,
      sessionExpired,
      login,
      logout,
      refreshSession,
      markSessionExpired,
      clearSessionExpired,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return ctx;
}
