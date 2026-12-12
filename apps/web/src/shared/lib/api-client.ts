import type { StaffAuthMetadata } from '@classroomcast/shared';
import { apiUrl } from '../config/env';
import {
  canPersistStaffAuthCoordination,
  getStaffAuthMetadataSnapshot,
  isLogoutPending,
  isStaffAuthMetadata,
  isStaffSessionInvalid,
  markStaffSessionInvalid,
  publishStaffAuthSignal,
  setStaffAuthMetadata,
  subscribeToStaffAuthSignals,
} from '@/features/auth/auth-coordination';

const ACCESS_RENEWAL_SKEW_MS = 60_000;
const RENEWAL_RETRY_COOLDOWN_MS = 5_000;
const REFRESH_REQUEST_TIMEOUT_MS = 15_000;
const REFRESH_LOCK_NAME = 'classroomcast-staff-refresh';
const RENEWAL_COOLDOWN_KEY = 'classroomcast.staff.renewal-cooldown';

export class StaffLogoutPendingError extends Error {
  constructor() {
    super('Staff logout is pending confirmation.');
    this.name = 'StaffLogoutPendingError';
  }
}

export class StaffRefreshCoordinationUnavailableError extends Error {
  constructor() {
    super(
      'This browser cannot safely coordinate staff token renewal across tabs.',
    );
    this.name = 'StaffRefreshCoordinationUnavailableError';
  }
}

class StaffRenewalCooldownError extends Error {
  constructor() {
    super('Staff token renewal is waiting for the retry cooldown.');
    this.name = 'StaffRenewalCooldownError';
  }
}

export function apiFetch(path: string, options: RequestInit = {}) {
  if (!apiUrl) {
    throw new Error('VITE_API_URL is missing from the web environment.');
  }

  return fetch(`${apiUrl}/${path.replace(/^\/+/, '')}`, {
    credentials: 'include',
    ...options,
  });
}

let refreshInFlight: Promise<Response> | undefined;
let renewalRetryAfter = 0;
let renewalCooldownRevision: string | null | undefined;

function clearCooldownForChangedSession(): void {
  const revision = getStaffAuthMetadataSnapshot()?.revision ?? null;
  if (
    renewalCooldownRevision !== undefined &&
    renewalCooldownRevision !== revision
  ) {
    clearRenewalCooldown();
  }
}

function startRenewalCooldown(): void {
  renewalRetryAfter = Date.now() + RENEWAL_RETRY_COOLDOWN_MS;
  renewalCooldownRevision = getStaffAuthMetadataSnapshot()?.revision ?? null;
  try {
    window.localStorage.setItem(
      RENEWAL_COOLDOWN_KEY,
      JSON.stringify({
        retryAfter: renewalRetryAfter,
        revision: renewalCooldownRevision,
      }),
    );
  } catch {
    // Refresh is already fail-closed when coordination storage is unavailable.
  }
}

function clearRenewalCooldown(): void {
  renewalRetryAfter = 0;
  renewalCooldownRevision = undefined;
  try {
    window.localStorage.removeItem(RENEWAL_COOLDOWN_KEY);
  } catch {
    // The local cooldown still clears for this tab.
  }
}

function getRenewalRetryAfter(): number {
  let retryAfter = renewalRetryAfter;
  try {
    const stored = window.localStorage.getItem(RENEWAL_COOLDOWN_KEY);
    if (stored) {
      const value: unknown = JSON.parse(stored);
      if (
        value &&
        typeof value === 'object' &&
        'retryAfter' in value &&
        typeof value.retryAfter === 'number' &&
        'revision' in value &&
        (typeof value.revision === 'string' || value.revision === null)
      ) {
        const revision = getStaffAuthMetadataSnapshot()?.revision ?? null;
        if (value.revision === revision) {
          retryAfter = Math.max(retryAfter, value.retryAfter);
        } else {
          window.localStorage.removeItem(RENEWAL_COOLDOWN_KEY);
        }
      } else {
        window.localStorage.removeItem(RENEWAL_COOLDOWN_KEY);
      }
    }
  } catch {
    // Keep the same-tab cooldown if storage becomes temporarily unavailable.
  }
  return retryAfter;
}

async function requestRefresh(): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    REFRESH_REQUEST_TIMEOUT_MS,
  );
  try {
    return await apiFetch('/auth/refresh', {
      method: 'POST',
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

subscribeToStaffAuthSignals((signal) => {
  if (signal === 'metadata-updated' || signal === 'logout-complete')
    clearRenewalCooldown();
});

function withRefreshLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof window !== 'undefined') {
    if (!window.navigator.locks || !canPersistStaffAuthCoordination()) {
      return Promise.reject(new StaffRefreshCoordinationUnavailableError());
    }
    return window.navigator.locks
      .request(REFRESH_LOCK_NAME, operation)
      .then((result) => result);
  }
  return operation();
}

export async function withStaffRefreshLock<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const pendingRefresh = refreshInFlight;
  if (pendingRefresh) {
    try {
      await pendingRefresh;
    } catch {
      // Logout still needs to revoke the session after a failed renewal.
    }
  }
  if (typeof window !== 'undefined' && window.navigator.locks) {
    return withRefreshLock(operation);
  }
  return operation();
}

export function getEstimatedStaffServerTime(
  metadata: StaffAuthMetadata,
  localNow = Date.now(),
): number {
  const snapshot = getStaffAuthMetadataSnapshot();
  if (
    snapshot &&
    snapshot.metadata.serverTime === metadata.serverTime &&
    snapshot.metadata.accessExpiresAt === metadata.accessExpiresAt &&
    snapshot.metadata.sessionExpiresAt === metadata.sessionExpiresAt
  ) {
    return localNow + Date.parse(metadata.serverTime) - snapshot.receivedAt;
  }
  return localNow;
}

async function isSessionExpired(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  try {
    const body: unknown = await response.clone().json();
    return (
      Boolean(body) &&
      body !== null &&
      typeof body === 'object' &&
      'code' in body &&
      body.code === 'SESSION_EXPIRED'
    );
  } catch {
    return false;
  }
}

function expiredResponse(): Response {
  return Response.json({ code: 'SESSION_EXPIRED' }, { status: 401 });
}

function markSessionExpired(): Response {
  markStaffSessionInvalid();
  publishStaffAuthSignal('session-expired');
  return expiredResponse();
}

function makeSuccessfulRenewalResponse(): Response {
  return new Response(null, { status: 204 });
}

type RenewalReason = 'needed' | 'reactive';

async function renewAccess(
  reason: RenewalReason,
  observedRevision?: string | null,
): Promise<Response> {
  if (isLogoutPending()) throw new StaffLogoutPendingError();
  if (isStaffSessionInvalid()) return expiredResponse();
  if (refreshInFlight) return refreshInFlight;

  publishStaffAuthSignal('refresh-start');
  refreshInFlight = withRefreshLock(async () => {
    if (isLogoutPending()) throw new StaffLogoutPendingError();
    if (isStaffSessionInvalid()) return expiredResponse();

    const latest = getStaffAuthMetadataSnapshot();
    if (latest) {
      const now = getEstimatedStaffServerTime(latest.metadata);
      if (Date.parse(latest.metadata.sessionExpiresAt) <= now) {
        return markSessionExpired();
      }

      const accessRemaining = Date.parse(latest.metadata.accessExpiresAt) - now;
      const metadataChanged =
        observedRevision !== undefined && latest.revision !== observedRevision;
      if (
        (reason === 'needed' && accessRemaining > ACCESS_RENEWAL_SKEW_MS) ||
        (reason === 'reactive' && metadataChanged && accessRemaining > 0)
      ) {
        publishStaffAuthSignal('refresh-success');
        return makeSuccessfulRenewalResponse();
      }
    }

    clearCooldownForChangedSession();
    if (Date.now() < getRenewalRetryAfter())
      throw new StaffRenewalCooldownError();
    const response = await requestRefresh();
    if (isLogoutPending()) throw new StaffLogoutPendingError();

    if (response.ok) {
      const metadata: unknown = await response.clone().json();
      if (!isStaffAuthMetadata(metadata)) {
        throw new TypeError('The refresh response omitted expiry metadata.');
      }
      const saved = setStaffAuthMetadata(metadata);
      if (saved === 'unavailable')
        throw new StaffRefreshCoordinationUnavailableError();
      if (saved === 'blocked') {
        if (isLogoutPending()) throw new StaffLogoutPendingError();
        return markSessionExpired();
      }
      if (saved === 'stale') {
        const latest = getStaffAuthMetadataSnapshot();
        if (
          latest &&
          Date.parse(latest.metadata.sessionExpiresAt) >
            getEstimatedStaffServerTime(latest.metadata) &&
          Date.parse(latest.metadata.accessExpiresAt) >
            getEstimatedStaffServerTime(latest.metadata)
        ) {
          publishStaffAuthSignal('refresh-success');
          return makeSuccessfulRenewalResponse();
        }
        throw new StaffRefreshCoordinationUnavailableError();
      }
      clearRenewalCooldown();
      publishStaffAuthSignal('refresh-success');
      return response;
    }

    if (await isSessionExpired(response)) {
      clearRenewalCooldown();
      return markSessionExpired();
    }
    if (response.status >= 500) {
      startRenewalCooldown();
      publishStaffAuthSignal('refresh-unavailable');
    } else {
      publishStaffAuthSignal('refresh-success');
    }
    return response;
  })
    .catch((error: unknown) => {
      if (error instanceof StaffLogoutPendingError) throw error;
      if (error instanceof StaffRefreshCoordinationUnavailableError) {
        publishStaffAuthSignal('refresh-coordination-unavailable');
      } else if (!(error instanceof StaffRenewalCooldownError)) {
        startRenewalCooldown();
        publishStaffAuthSignal('refresh-unavailable');
      }
      throw error;
    })
    .finally(() => {
      refreshInFlight = undefined;
    });

  return refreshInFlight;
}

async function renewIfNeeded(): Promise<Response | null> {
  if (isLogoutPending()) throw new StaffLogoutPendingError();
  if (isStaffSessionInvalid()) return expiredResponse();

  const snapshot = getStaffAuthMetadataSnapshot();
  if (!snapshot) return null;

  const now = getEstimatedStaffServerTime(snapshot.metadata);
  if (Date.parse(snapshot.metadata.sessionExpiresAt) <= now)
    return markSessionExpired();
  if (
    Date.parse(snapshot.metadata.accessExpiresAt) - now >
    ACCESS_RENEWAL_SKEW_MS
  ) {
    return null;
  }

  return renewAccess('needed', snapshot.revision);
}

export async function renewStaffAccessIfNeeded(): Promise<void> {
  const response = await renewIfNeeded();
  if (
    response &&
    !response.ok &&
    !(await isSessionExpired(response)) &&
    response.status >= 500
  ) {
    publishStaffAuthSignal('refresh-unavailable');
  }
}

async function handlePreflightResponse(
  response: Response | null,
): Promise<Response | null> {
  if (!response) return null;
  if (response.ok) return null;
  return response.clone();
}

// Only staff-guarded endpoints opt in. Their SESSION_EXPIRED response precedes the handler.
export async function staffApiFetch(path: string, options: RequestInit = {}) {
  if (isLogoutPending()) throw new StaffLogoutPendingError();
  if (isStaffSessionInvalid()) return expiredResponse();

  let preflight: Response | null;
  try {
    preflight = await renewIfNeeded();
  } catch (error) {
    if (error instanceof StaffRefreshCoordinationUnavailableError)
      publishStaffAuthSignal('refresh-coordination-unavailable');
    else if (!(error instanceof StaffLogoutPendingError))
      publishStaffAuthSignal('connection-unavailable');
    throw error;
  }
  const preflightResponse = await handlePreflightResponse(preflight);
  if (preflightResponse) return preflightResponse;
  if (isLogoutPending()) throw new StaffLogoutPendingError();

  const observedRevision = getStaffAuthMetadataSnapshot()?.revision ?? null;
  let response: Response;
  try {
    response = await apiFetch(path, options);
  } catch (error) {
    publishStaffAuthSignal('connection-unavailable');
    throw error;
  }

  if (response.status !== 401) {
    if (response.ok || response.status === 403)
      publishStaffAuthSignal('session-active');
    return response;
  }
  if (!(await isSessionExpired(response))) return response;
  if (isLogoutPending()) throw new StaffLogoutPendingError();

  let renewed: Response;
  try {
    renewed = await renewAccess('reactive', observedRevision);
  } catch (error) {
    if (error instanceof StaffRefreshCoordinationUnavailableError)
      publishStaffAuthSignal('refresh-coordination-unavailable');
    else if (!(error instanceof StaffLogoutPendingError))
      publishStaffAuthSignal('connection-unavailable');
    throw error;
  }
  if (!renewed.ok) {
    if (await isSessionExpired(renewed)) return response;
    return renewed.clone();
  }

  if (isLogoutPending()) throw new StaffLogoutPendingError();
  try {
    const retried = await apiFetch(path, options);
    if (await isSessionExpired(retried)) {
      return markSessionExpired();
    }
    if (retried.ok || retried.status === 403)
      publishStaffAuthSignal('session-active');
    return retried;
  } catch (error) {
    publishStaffAuthSignal('connection-unavailable');
    throw error;
  }
}
