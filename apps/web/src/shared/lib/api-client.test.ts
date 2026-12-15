import { afterEach, expect, it, vi } from 'vitest';
import {
  beginLogoutPending,
  completeLogoutPending,
  getStaffAuthMetadata,
  markStaffSessionInvalid,
  setStaffAuthMetadata,
} from '@/features/auth/auth-coordination';
import {
  StaffRefreshCoordinationUnavailableError,
  renewStaffAccessIfNeeded,
  staffApiFetch,
} from './api-client';

vi.mock('../config/env', () => ({ apiUrl: 'http://localhost:4000/api' }));
afterEach(() => {
  completeLogoutPending();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

const expired = () =>
  Response.json({ code: 'SESSION_EXPIRED' }, { status: 401 });

function authMetadata(
  accessExpiresAt = Date.now() + 15 * 60_000,
  sessionExpiresAt = Date.now() + 8 * 60 * 60_000,
) {
  return {
    accessExpiresAt: new Date(accessExpiresAt).toISOString(),
    sessionExpiresAt: new Date(sessionExpiresAt).toISOString(),
    serverTime: new Date().toISOString(),
  };
}

it('shares one renewal between concurrent staff calls and retries each original request once', async () => {
  let refreshes = 0;
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes++;
        return Response.json(authMetadata());
      }
      expect(options.method).toBe('PATCH');
      expect(options.body).toBe('{"capacity":22}');
      return ++calls <= 2 ? expired() : Response.json({});
    }),
  );
  const edit = () =>
    staffApiFetch('/sessions/example', {
      method: 'PATCH',
      body: '{"capacity":22}',
    });
  const responses = await Promise.all([edit(), edit()]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(refreshes).toBe(1);
  expect(calls).toBe(4);
});

it('stops if the retried request is still unauthorized', async () => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/auth/refresh') ? Response.json(authMetadata()) : expired(),
  );
  vi.stubGlobal('fetch', fetch);
  expect((await staffApiFetch('/auth/me')).status).toBe(401);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('does not renew or log out after a 403 authorization failure', async () => {
  const fetch = vi.fn(async () => Response.json({}, { status: 403 }));
  vi.stubGlobal('fetch', fetch);

  expect((await staffApiFetch('/sessions/example')).status).toBe(403);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('blocks protected requests while logout is pending', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  beginLogoutPending();

  await expect(staffApiFetch('/sessions')).rejects.toThrow(
    'Staff logout is pending confirmation.',
  );
  expect(fetch).not.toHaveBeenCalled();
});

it('creates a classroom in one request after renewing an expired access token', async () => {
  setStaffAuthMetadata(authMetadata(Date.now() - 1));
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    calls.push(url);
    if (url.endsWith('/auth/refresh')) return Response.json(authMetadata());
    return Response.json({ id: 'classroom-1' });
  });
  vi.stubGlobal('fetch', fetch);

  const response = await staffApiFetch('/sessions', {
    method: 'POST',
    body: '{"name":"One click"}',
  });

  expect(response.status).toBe(200);
  expect(calls.map((url) => url.split('/api')[1])).toEqual([
    '/auth/refresh',
    '/sessions',
  ]);
  expect(calls.filter((url) => url.endsWith('/sessions'))).toHaveLength(1);
});

it('does not renew after the absolute session deadline', async () => {
  setStaffAuthMetadata(authMetadata(Date.now() - 1, Date.now() - 1));
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);

  const response = await staffApiFetch('/sessions');

  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ code: 'SESSION_EXPIRED' });
  expect(fetch).not.toHaveBeenCalled();
});

it('shares timer-based and pre-request renewal', async () => {
  setStaffAuthMetadata(authMetadata(Date.now() - 1));
  let resolveRefresh!: (response: Response) => void;
  const pendingRefresh = new Promise<Response>((resolve) => {
    resolveRefresh = resolve;
  });
  let refreshes = 0;
  let protectedRequests = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes++;
        return pendingRefresh;
      }
      protectedRequests++;
      return Response.json({});
    }),
  );

  const protectedRequest = staffApiFetch('/sessions');
  await Promise.resolve();
  const proactiveRenewal = renewStaffAccessIfNeeded();
  resolveRefresh(Response.json(authMetadata()));
  await Promise.all([protectedRequest, proactiveRenewal]);

  expect(refreshes).toBe(1);
  expect(protectedRequests).toBe(1);
});

it('does not repeat renewal attempts during a short network outage', async () => {
  setStaffAuthMetadata(authMetadata(Date.now() - 1));
  const fetch = vi.fn(async () => {
    throw new TypeError('Network unavailable');
  });
  vi.stubGlobal('fetch', fetch);

  await expect(staffApiFetch('/sessions')).rejects.toThrow(
    'Network unavailable',
  );
  await expect(staffApiFetch('/sessions')).rejects.toThrow(
    'Staff token renewal is waiting for the retry cooldown.',
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('does not restore auth or send the original operation when logout races renewal', async () => {
  const originalMetadata = authMetadata(Date.now() - 1);
  setStaffAuthMetadata(originalMetadata);
  let resolveRefresh!: (response: Response) => void;
  const pendingRefresh = new Promise<Response>((resolve) => {
    resolveRefresh = resolve;
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async () => pendingRefresh);
  vi.stubGlobal('fetch', fetch);

  const protectedRequest = staffApiFetch('/sessions');
  await Promise.resolve();
  beginLogoutPending();
  resolveRefresh(Response.json(authMetadata()));

  await expect(protectedRequest).rejects.toThrow(
    'Staff logout is pending confirmation.',
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toContain('/auth/refresh');
});

it('does not renew after the session has been marked invalid', async () => {
  markStaffSessionInvalid();
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);

  const response = await staffApiFetch('/sessions');

  expect(response.status).toBe(401);
  expect(fetch).not.toHaveBeenCalled();
});

it('rejects stale metadata instead of overwriting a newer session state', () => {
  const newer = authMetadata(Date.now());
  const older = authMetadata(Date.now() - 60_000);

  expect(setStaffAuthMetadata(newer)).toBe('stored');
  expect(setStaffAuthMetadata(older)).toBe('stale');
  expect(getStaffAuthMetadata()).toEqual(newer);
});

it('fails closed with an explicit error when Web Locks are unavailable', async () => {
  setStaffAuthMetadata(authMetadata(Date.now() - 1));
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: undefined,
  });
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);

  await expect(staffApiFetch('/sessions')).rejects.toBeInstanceOf(
    StaffRefreshCoordinationUnavailableError,
  );
  expect(fetch).not.toHaveBeenCalled();
});
