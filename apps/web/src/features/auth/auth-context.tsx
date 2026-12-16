import { connectRealtime } from '@/shared/lib/realtime';
import type {
  RealtimeEvents,
  StaffAuthMetadata,
  StaffLoginRequest,
  StaffUser,
} from '@classroomcast/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  beginLogoutPending,
  completeLogoutPending,
  getStaffAuthMetadata,
  isLogoutPending,
  markStaffSessionInvalid,
  publishStaffAuthSignal,
  subscribeToStaffAuthSignals,
  type StaffAuthSignal,
} from './auth-coordination';
import {
  fetchCurrentStaff,
  loginStaff,
  logoutStaff,
  type LoginStaffResult,
} from './auth-api';
import {
  getEstimatedStaffServerTime,
  renewStaffAccessIfNeeded,
} from '@/shared/lib/api-client';

export type AuthState =
  | { status: 'initializing' }
  | {
      status: 'authenticated';
      user: StaffUser;
      metadata: StaffAuthMetadata;
    }
  | {
      status: 'refreshing';
      user: StaffUser;
      metadata: StaffAuthMetadata;
    }
  | {
      status: 'connection-unavailable';
      reason?: 'browser-unsupported';
      user?: StaffUser;
      metadata?: StaffAuthMetadata;
    }
  | { status: 'session-expired' }
  | {
      status: 'logout-pending';
      failure?: 'storage' | 'unconfirmed' | 'unavailable';
    }
  | { status: 'unauthenticated'; notice?: 'signed-out' };

export type AuthStatus = AuthState['status'];
export type LogoutResult = 'confirmed' | 'pending';

export interface AuthContextValue {
  state: AuthState;
  status: AuthStatus;
  user: StaffUser | null;
  metadata: StaffAuthMetadata | null;
  sessionExpired: boolean;
  logoutPending: boolean;
  login: (credentials: StaffLoginRequest) => Promise<LoginStaffResult>;
  logout: () => Promise<LogoutResult>;
  refreshSession: () => Promise<void>;
  clearSessionExpired: () => void;
  subscribeRealtime: (handlers: Partial<RealtimeEvents>) => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
}

function userFromState(state: AuthState): StaffUser | null {
  return state.status === 'authenticated' || state.status === 'refreshing'
    ? state.user
    : state.status === 'connection-unavailable'
      ? (state.user ?? null)
      : null;
}

function metadataFromState(state: AuthState): StaffAuthMetadata | null {
  return state.status === 'authenticated' ||
    state.status === 'refreshing' ||
    state.status === 'connection-unavailable'
    ? (state.metadata ?? null)
    : null;
}

function stateFromFetch(
  result: Awaited<ReturnType<typeof fetchCurrentStaff>>,
  previousUser?: StaffUser,
  previousMetadata?: StaffAuthMetadata,
): AuthState {
  if (result.status === 'authenticated')
    return {
      status: 'authenticated',
      user: result.user,
      metadata: result.metadata,
    };
  if (result.status === 'unauthenticated')
    return result.expired
      ? { status: 'session-expired' }
      : { status: 'unauthenticated' };
  return {
    status: 'connection-unavailable',
    ...(result.reason ? { reason: result.reason } : {}),
    ...(previousUser ? { user: previousUser } : {}),
    ...(previousMetadata ? { metadata: previousMetadata } : {}),
  };
}

/**
 * Holds staff authentication state across the app. Auth state is never stored
 * in browser storage; only a non-sensitive logout-pending marker is persisted.
 */
export function AuthProvider({ children }: AuthProviderProps) {
  const [state, setState] = useState<AuthState>(() =>
    isLogoutPending()
      ? { status: 'logout-pending' }
      : { status: 'initializing' },
  );
  const stateRef = useRef(state);
  const revision = useRef(0);
  const mounted = useRef(false);
  const logoutInFlight = useRef<Promise<LogoutResult> | null>(null);

  const updateState = useCallback((next: AuthState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const loadSession = useCallback(
    async (expectedRevision: number) => {
      const previousUser = userFromState(stateRef.current);
      const previousMetadata = metadataFromState(stateRef.current);
      const result = await fetchCurrentStaff();
      if (
        !mounted.current ||
        expectedRevision !== revision.current ||
        isLogoutPending()
      ) {
        return;
      }
      updateState(
        stateFromFetch(
          result,
          previousUser ?? undefined,
          previousMetadata ?? undefined,
        ),
      );
    },
    [updateState],
  );

  const refreshSession = useCallback(async () => {
    if (isLogoutPending()) {
      updateState({ status: 'logout-pending' });
      return;
    }
    const previousUser = userFromState(stateRef.current);
    const previousMetadata = metadataFromState(stateRef.current);
    if (previousUser && previousMetadata)
      updateState({
        status: 'refreshing',
        user: previousUser,
        metadata: previousMetadata,
      });
    const expectedRevision = revision.current;
    const result = await fetchCurrentStaff();
    if (expectedRevision !== revision.current || isLogoutPending()) return;
    updateState(
      stateFromFetch(
        result,
        previousUser ?? undefined,
        previousMetadata ?? undefined,
      ),
    );
  }, [updateState]);

  useEffect(() => {
    mounted.current = true;

    const handleSignal = (signal: StaffAuthSignal) => {
      const current = stateRef.current;
      const currentUser = userFromState(current);

      if (signal === 'logout-pending') {
        revision.current += 1;
        updateState({ status: 'logout-pending' });
        return;
      }
      if (signal === 'logout-complete') {
        revision.current += 1;
        updateState({ status: 'unauthenticated', notice: 'signed-out' });
        return;
      }
      if (isLogoutPending()) {
        updateState({ status: 'logout-pending' });
        return;
      }
      if (signal === 'metadata-updated') {
        const metadata = getStaffAuthMetadata();
        if (currentUser && metadata) {
          updateState({ status: 'authenticated', user: currentUser, metadata });
        }
        return;
      }
      if (signal === 'session-expired') {
        if (currentUser) {
          revision.current += 1;
          updateState({ status: 'session-expired' });
        }
        return;
      }
      if (signal === 'refresh-start') {
        const metadata = metadataFromState(current) ?? getStaffAuthMetadata();
        if (currentUser && metadata)
          updateState({
            status: 'refreshing',
            user: currentUser,
            metadata,
          });
        return;
      }
      if (signal === 'refresh-success') {
        const metadata = getStaffAuthMetadata() ?? metadataFromState(current);
        if (currentUser && metadata)
          updateState({
            status: 'authenticated',
            user: currentUser,
            metadata,
          });
        else if (
          current.status === 'unauthenticated' ||
          current.status === 'session-expired'
        ) {
          revision.current += 1;
          updateState({ status: 'initializing' });
          void loadSession(revision.current);
        }
        return;
      }
      if (signal === 'refresh-coordination-unavailable') {
        updateState({
          status: 'connection-unavailable',
          reason: 'browser-unsupported',
          ...(currentUser ? { user: currentUser } : {}),
          ...(metadataFromState(current)
            ? { metadata: metadataFromState(current)! }
            : {}),
        });
        return;
      }
      if (
        signal === 'refresh-unavailable' ||
        signal === 'connection-unavailable'
      ) {
        updateState({
          status: 'connection-unavailable',
          ...(currentUser ? { user: currentUser } : {}),
          ...(metadataFromState(current)
            ? { metadata: metadataFromState(current)! }
            : {}),
        });
        return;
      }
      if (signal === 'session-active') {
        const metadata = getStaffAuthMetadata() ?? metadataFromState(current);
        if (currentUser && metadata)
          updateState({
            status: 'authenticated',
            user: currentUser,
            metadata,
          });
        else if (
          current.status === 'unauthenticated' ||
          current.status === 'session-expired'
        ) {
          revision.current += 1;
          updateState({ status: 'initializing' });
          void loadSession(revision.current);
        }
      }
    };

    const unsubscribe = subscribeToStaffAuthSignals(handleSignal);
    if (isLogoutPending()) {
      if (stateRef.current.status !== 'logout-pending') {
        queueMicrotask(() => {
          if (mounted.current && isLogoutPending())
            handleSignal('logout-pending');
        });
      }
    } else {
      const expectedRevision = revision.current;
      void loadSession(expectedRevision);
    }

    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [loadSession, updateState]);

  const metadata = metadataFromState(state);

  useEffect(() => {
    if (!metadata) return;

    let timer: number | undefined;
    let disposed = false;
    const checkAndSchedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (
        disposed ||
        isLogoutPending() ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }

      const now = getEstimatedStaffServerTime(metadata);
      const accessRemaining = Date.parse(metadata.accessExpiresAt) - now;
      const sessionRemaining = Date.parse(metadata.sessionExpiresAt) - now;
      if (sessionRemaining <= 0) {
        markStaffSessionInvalid();
        publishStaffAuthSignal('session-expired');
        return;
      }
      if (accessRemaining <= 60_000) {
        void renewStaffAccessIfNeeded().catch(() => undefined);
        return;
      }

      timer = window.setTimeout(
        checkAndSchedule,
        Math.max(1, Math.min(accessRemaining - 60_000, sessionRemaining)),
      );
    };

    document.addEventListener('visibilitychange', checkAndSchedule);
    window.addEventListener('focus', checkAndSchedule);
    window.addEventListener('online', checkAndSchedule);
    window.addEventListener('pageshow', checkAndSchedule);
    checkAndSchedule();

    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkAndSchedule);
      window.removeEventListener('focus', checkAndSchedule);
      window.removeEventListener('online', checkAndSchedule);
      window.removeEventListener('pageshow', checkAndSchedule);
    };
  }, [metadata]);

  const login = useCallback(
    async (credentials: StaffLoginRequest): Promise<LoginStaffResult> => {
      if (isLogoutPending() || stateRef.current.status === 'logout-pending')
        return { status: 'logout_pending' };

      const expectedRevision = revision.current;
      const result = await loginStaff(credentials);
      if (expectedRevision !== revision.current || isLogoutPending()) {
        return { status: 'logout_pending' };
      }
      if (result.status === 'ok') {
        revision.current += 1;
        updateState({
          status: 'authenticated',
          user: result.user,
          metadata: result.metadata,
        });
        publishStaffAuthSignal('session-active');
        publishStaffAuthSignal('sessions-updated');
      }
      return result;
    },
    [updateState],
  );

  const logout = useCallback(async (): Promise<LogoutResult> => {
    if (logoutInFlight.current) return logoutInFlight.current;

    const attempt = (async (): Promise<LogoutResult> => {
      revision.current += 1;
      updateState({ status: 'logout-pending' });
      if (!beginLogoutPending()) {
        updateState({ status: 'logout-pending', failure: 'storage' });
        return 'pending';
      }

      const result = await logoutStaff();
      if (result.status === 'confirmed') {
        if (completeLogoutPending()) {
          revision.current += 1;
          updateState({ status: 'unauthenticated', notice: 'signed-out' });
          return 'confirmed';
        }
        updateState({ status: 'logout-pending', failure: 'storage' });
        return 'pending';
      }

      if (!isLogoutPending()) {
        updateState({ status: 'unauthenticated', notice: 'signed-out' });
        return 'confirmed';
      }

      updateState({
        status: 'logout-pending',
        failure:
          result.status === 'unavailable' ? 'unavailable' : 'unconfirmed',
      });
      return 'pending';
    })();
    logoutInFlight.current = attempt;
    try {
      return await attempt;
    } finally {
      if (logoutInFlight.current === attempt) logoutInFlight.current = null;
    }
  }, [updateState]);

  const clearSessionExpired = useCallback(() => {
    if (stateRef.current.status === 'session-expired')
      updateState({ status: 'unauthenticated' });
  }, [updateState]);

  const realtimeListenersRef = useRef<Set<Partial<RealtimeEvents>>>(new Set());
  const subscribeRealtime = useCallback((handlers: Partial<RealtimeEvents>) => {
    realtimeListenersRef.current.add(handlers);
    return () => {
      realtimeListenersRef.current.delete(handlers);
    };
  }, []);

  const status = state.status;
  const user = userFromState(state);
  const currentMetadata = metadataFromState(state);
  const sessionExpired = state.status === 'session-expired';
  const logoutPending = state.status === 'logout-pending' || isLogoutPending();
  const staffId =
    status === 'authenticated' && !logoutPending ? user?.id : undefined;
  const accessExpiry = currentMetadata?.accessExpiresAt;
  useEffect(() => {
    if (!staffId || !accessExpiry) return;
    return connectRealtime(
      { kind: 'staff' },
      {
        'session:ready': (session) => {
          for (const listener of realtimeListenersRef.current) {
            listener['session:ready']?.(session);
          }
        },
        'session:expired': () => {
          for (const listener of realtimeListenersRef.current) {
            listener['session:expired']?.();
          }
        },
        'admission:requested': (notice) => {
          for (const listener of realtimeListenersRef.current) {
            listener['admission:requested']?.(notice);
          }
        },
        'admission:approved': (notice) => {
          for (const listener of realtimeListenersRef.current) {
            listener['admission:approved']?.(notice);
          }
        },
        'admission:rejected': (notice) => {
          for (const listener of realtimeListenersRef.current) {
            listener['admission:rejected']?.(notice);
          }
        },
      },
    );
  }, [staffId, accessExpiry]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      status,
      user,
      metadata: currentMetadata,
      sessionExpired,
      logoutPending,
      login,
      logout,
      refreshSession,
      clearSessionExpired,
      subscribeRealtime,
    }),
    [
      state,
      status,
      user,
      currentMetadata,
      sessionExpired,
      logoutPending,
      login,
      logout,
      refreshSession,
      clearSessionExpired,
      subscribeRealtime,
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
