import type {
  ApiErrorResponse,
  StaffAuthMetadata,
  StaffLoginRequest,
  StaffLoginResponse,
  StaffProfileResponse,
  StaffUser,
} from '@classroomcast/shared';
import {
  apiFetch,
  staffApiFetch,
  StaffRefreshCoordinationUnavailableError,
  withStaffRefreshLock,
} from '@/shared/lib/api-client';
import {
  isLogoutPending,
  isStaffSessionInvalid,
  publishStaffAuthSignal,
  setStaffAuthMetadata,
} from './auth-coordination';

export type FetchCurrentStaffResult =
  | {
      status: 'authenticated';
      user: StaffUser;
      metadata: StaffAuthMetadata;
    }
  | { status: 'unauthenticated'; expired: boolean }
  | { status: 'unavailable'; reason?: 'browser-unsupported' };

export type LoginStaffResult =
  | { status: 'ok'; user: StaffUser; metadata: StaffAuthMetadata }
  | { status: 'invalid_credentials' }
  | { status: 'invalid_request' }
  | { status: 'access_denied' }
  | { status: 'rate_limited'; retryAfterSeconds: number | null }
  | { status: 'unavailable' }
  | { status: 'logout_pending' };

export type LogoutStaffResult =
  | { status: 'confirmed' }
  | { status: 'unconfirmed' }
  | { status: 'unavailable' };

function parseRetryAfterSeconds(value: string | null): number | null {
  if (!value) return null;

  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds : null;
  }

  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt)
    ? null
    : Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as ApiErrorResponse;
    return typeof body.code === 'string' ? body.code : undefined;
  } catch {
    return undefined;
  }
}

export async function fetchCurrentStaff(): Promise<FetchCurrentStaffResult> {
  try {
    const response = await staffApiFetch('/auth/me');
    if (response.ok) {
      const { accessExpiresAt, sessionExpiresAt, serverTime, ...user } =
        (await response.json()) as StaffProfileResponse;
      const metadata = { accessExpiresAt, sessionExpiresAt, serverTime };
      const saved = await withStaffRefreshLock(async () => {
        if (isLogoutPending()) return 'blocked' as const;
        return setStaffAuthMetadata(metadata);
      });
      if (saved !== 'stored') {
        if (saved === 'blocked' && isStaffSessionInvalid())
          return { status: 'unauthenticated', expired: true };
        if (saved === 'unavailable')
          publishStaffAuthSignal('refresh-coordination-unavailable');
        return { status: 'unavailable' };
      }
      return { status: 'authenticated', user, metadata };
    }
    if (response.status === 401) {
      const code = await readErrorCode(response);
      return {
        status: 'unauthenticated',
        expired: code === 'SESSION_EXPIRED',
      };
    }
    return { status: 'unavailable' };
  } catch (error) {
    return {
      status: 'unavailable',
      ...(error instanceof StaffRefreshCoordinationUnavailableError
        ? { reason: 'browser-unsupported' as const }
        : {}),
    };
  }
}

export async function loginStaff(
  credentials: StaffLoginRequest,
): Promise<LoginStaffResult> {
  try {
    return await withStaffRefreshLock(async () => {
      if (isLogoutPending()) return { status: 'logout_pending' };
      const response = await apiFetch('/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(credentials),
      });
      if (isLogoutPending()) return { status: 'logout_pending' };

      if (response.ok) {
        const data = (await response.json()) as StaffLoginResponse;
        if (isLogoutPending()) return { status: 'logout_pending' };
        const { accessExpiresAt, sessionExpiresAt, serverTime, ...user } = data;
        const metadata = { accessExpiresAt, sessionExpiresAt, serverTime };
        const saved = setStaffAuthMetadata(metadata, 'login');
        if (saved !== 'stored') {
          if (saved === 'unavailable')
            publishStaffAuthSignal('refresh-coordination-unavailable');
          return { status: 'unavailable' };
        }
        return { status: 'ok', user, metadata };
      }

      const code = await readErrorCode(response);
      if (response.status === 401 || code === 'INVALID_CREDENTIALS') {
        return { status: 'invalid_credentials' };
      }
      if (response.status === 400 || code === 'INVALID_REQUEST') {
        return { status: 'invalid_request' };
      }
      if (response.status === 403 || code === 'ACCESS_DENIED') {
        return { status: 'access_denied' };
      }
      if (response.status === 429 || code === 'RATE_LIMITED') {
        return {
          status: 'rate_limited',
          retryAfterSeconds: parseRetryAfterSeconds(
            response.headers.get('Retry-After'),
          ),
        };
      }
      return { status: 'unavailable' };
    });
  } catch {
    return { status: 'unavailable' };
  }
}

export async function logoutStaff(): Promise<LogoutStaffResult> {
  try {
    const response = await withStaffRefreshLock(() =>
      apiFetch('/auth/logout', { method: 'POST' }),
    );
    if (response.status === 204) return { status: 'confirmed' };
    if (response.status >= 500) return { status: 'unavailable' };
    return { status: 'unconfirmed' };
  } catch {
    return { status: 'unavailable' };
  }
}
