import type {
  ApiErrorResponse,
  StaffLoginRequest,
  StaffLoginResponse,
  StaffUser,
} from '@classroomcast/shared';
import { apiFetch } from '@/shared/lib/api-client';

export type FetchCurrentStaffResult =
  | { status: 'authenticated'; user: StaffUser }
  | { status: 'unauthenticated'; expired: boolean }
  | { status: 'unavailable' };

export type LoginStaffResult =
  | { status: 'ok'; user: StaffUser; expiresAt: string }
  | { status: 'invalid_credentials' }
  | { status: 'invalid_request' }
  | { status: 'access_denied' }
  | { status: 'rate_limited'; retryAfterSeconds: number | null }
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
    const response = await apiFetch('/auth/me');
    if (response.ok) {
      const user = (await response.json()) as StaffUser;
      return { status: 'authenticated', user };
    }
    if (response.status === 401) {
      const code = await readErrorCode(response);
      return {
        status: 'unauthenticated',
        expired: code === 'SESSION_EXPIRED',
      };
    }
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function loginStaff(
  credentials: StaffLoginRequest,
): Promise<LoginStaffResult> {
  try {
    const response = await apiFetch('/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(credentials),
    });

    if (response.ok) {
      const data = (await response.json()) as StaffLoginResponse;
      const { expiresAt, ...user } = data;
      return { status: 'ok', user, expiresAt };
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
  } catch {
    return { status: 'unavailable' };
  }
}

export async function logoutStaff(): Promise<void> {
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } catch {
    // Clearing local auth state still completes sign-out even if the server
    // cookie already expired or the local server is temporarily unreachable.
  }
}
