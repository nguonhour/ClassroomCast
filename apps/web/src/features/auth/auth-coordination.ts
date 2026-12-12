import type { StaffAuthMetadata } from '@classroomcast/shared';

export type StaffAuthSignal =
  | 'logout-pending'
  | 'logout-complete'
  | 'session-expired'
  | 'refresh-start'
  | 'refresh-success'
  | 'refresh-unavailable'
  | 'refresh-coordination-unavailable'
  | 'connection-unavailable'
  | 'session-active'
  | 'sessions-updated'
  | 'metadata-updated';

const LOGOUT_PENDING_KEY = 'classroomcast.staff.logout-pending';
const AUTH_SIGNAL_KEY = 'classroomcast.staff.auth-signal';
const AUTH_METADATA_KEY = 'classroomcast.staff.auth-metadata';
const SESSION_INVALID_KEY = 'classroomcast.staff.session-invalid';
const AUTH_SIGNAL_EVENT = 'classroomcast:staff-auth';
const COORDINATION_PROBE_KEY = 'classroomcast.staff.coordination-probe';

let logoutPendingInMemory = false;
let sessionInvalidInMemory = false;
let metadataInMemory: AuthMetadataSnapshot | null = null;
let signalSequence = 0;

export interface AuthMetadataSnapshot {
  metadata: StaffAuthMetadata;
  revision: string;
  receivedAt: number;
}

export function isStaffAuthMetadata(
  value: unknown,
): value is StaffAuthMetadata {
  if (!value || typeof value !== 'object') return false;
  const metadata = value as Partial<StaffAuthMetadata>;
  return (
    typeof metadata.accessExpiresAt === 'string' &&
    Number.isFinite(Date.parse(metadata.accessExpiresAt)) &&
    typeof metadata.sessionExpiresAt === 'string' &&
    Number.isFinite(Date.parse(metadata.sessionExpiresAt)) &&
    typeof metadata.serverTime === 'string' &&
    Number.isFinite(Date.parse(metadata.serverTime))
  );
}

function parseMetadataSnapshot(value: string): AuthMetadataSnapshot | null {
  try {
    const snapshot: unknown = JSON.parse(value);
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !('metadata' in snapshot) ||
      !('revision' in snapshot) ||
      typeof snapshot.revision !== 'string' ||
      !('receivedAt' in snapshot) ||
      typeof snapshot.receivedAt !== 'number' ||
      !Number.isFinite(snapshot.receivedAt) ||
      !isStaffAuthMetadata(snapshot.metadata)
    ) {
      return null;
    }
    return {
      metadata: snapshot.metadata,
      revision: snapshot.revision,
      receivedAt: snapshot.receivedAt,
    };
  } catch {
    return null;
  }
}

function dispatch(signal: StaffAuthSignal) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<StaffAuthSignal>(AUTH_SIGNAL_EVENT, { detail: signal }),
    );
  }
}

export function isLogoutPending(): boolean {
  if (logoutPendingInMemory) return true;
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(LOGOUT_PENDING_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function isStaffSessionInvalid(): boolean {
  if (sessionInvalidInMemory) return true;
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(SESSION_INVALID_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function canPersistStaffAuthCoordination(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    window.localStorage.setItem(COORDINATION_PROBE_KEY, '1');
    window.localStorage.removeItem(COORDINATION_PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getStaffAuthMetadataSnapshot(): AuthMetadataSnapshot | null {
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(AUTH_METADATA_KEY);
      if (saved) {
        const snapshot = parseMetadataSnapshot(saved);
        if (snapshot) {
          metadataInMemory = snapshot;
          return snapshot;
        }
      }
    }
  } catch {
    // Continue with the in-memory copy when storage is unavailable.
  }
  return metadataInMemory;
}

export function getStaffAuthMetadata(): StaffAuthMetadata | null {
  return getStaffAuthMetadataSnapshot()?.metadata ?? null;
}

function metadataIsOlder(
  incoming: StaffAuthMetadata,
  current: StaffAuthMetadata,
): boolean {
  const incomingSessionExpiry = Date.parse(incoming.sessionExpiresAt);
  const currentSessionExpiry = Date.parse(current.sessionExpiresAt);
  if (incomingSessionExpiry !== currentSessionExpiry)
    return incomingSessionExpiry < currentSessionExpiry;

  const incomingAccessExpiry = Date.parse(incoming.accessExpiresAt);
  const currentAccessExpiry = Date.parse(current.accessExpiresAt);
  if (incomingAccessExpiry !== currentAccessExpiry)
    return incomingAccessExpiry < currentAccessExpiry;

  return Date.parse(incoming.serverTime) < Date.parse(current.serverTime);
}

export function setStaffAuthMetadata(
  metadata: StaffAuthMetadata,
  source: 'login' | 'session' = 'session',
): 'stored' | 'stale' | 'blocked' | 'unavailable' {
  if (!isStaffAuthMetadata(metadata)) {
    throw new TypeError('Invalid staff authentication metadata.');
  }
  if (isLogoutPending()) return 'blocked';
  if (source !== 'login' && isStaffSessionInvalid()) return 'blocked';

  const current = getStaffAuthMetadataSnapshot();
  if (current && metadataIsOlder(metadata, current.metadata)) return 'stale';

  const revision = `${Date.now()}:${++signalSequence}:${Math.random()}`;
  const next = { metadata, revision, receivedAt: Date.now() };
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(AUTH_METADATA_KEY, JSON.stringify(next));
      if (source === 'login')
        window.localStorage.removeItem(SESSION_INVALID_KEY);
    }
  } catch {
    return 'unavailable';
  }
  metadataInMemory = next;
  if (source === 'login') sessionInvalidInMemory = false;
  dispatch('metadata-updated');
  return 'stored';
}

export function markStaffSessionInvalid(): void {
  metadataInMemory = null;
  sessionInvalidInMemory = true;
  try {
    window.localStorage.removeItem(AUTH_METADATA_KEY);
    window.localStorage.setItem(SESSION_INVALID_KEY, '1');
  } catch {
    // Same-tab callers retain the invalid marker if storage is unavailable.
  }
}

function clearStaffAuthMetadata(): void {
  metadataInMemory = null;
  sessionInvalidInMemory = false;
  try {
    window.localStorage.removeItem(AUTH_METADATA_KEY);
    window.localStorage.removeItem(SESSION_INVALID_KEY);
  } catch {
    // Logout confirmation remains authoritative even if metadata cleanup fails.
  }
}

export function beginLogoutPending(): boolean {
  logoutPendingInMemory = true;
  let persisted = false;
  try {
    window.localStorage.setItem(LOGOUT_PENDING_KEY, '1');
    persisted = true;
  } catch {
    persisted = false;
  }
  dispatch('logout-pending');
  return persisted;
}

export function completeLogoutPending(): boolean {
  clearStaffAuthMetadata();
  try {
    window.localStorage.removeItem(LOGOUT_PENDING_KEY);
  } catch {
    return false;
  }
  logoutPendingInMemory = false;
  dispatch('logout-complete');
  return true;
}

export function publishStaffAuthSignal(signal: StaffAuthSignal): void {
  dispatch(signal);
  if (
    signal === 'logout-pending' ||
    signal === 'logout-complete' ||
    typeof window === 'undefined'
  ) {
    return;
  }

  signalSequence += 1;
  const nonce = `${Date.now()}:${signalSequence}:${Math.random()}`;
  try {
    window.localStorage.setItem(AUTH_SIGNAL_KEY, `${signal}:${nonce}`);
  } catch {
    // Same-tab listeners still receive the event if storage is unavailable.
  }
}

export function subscribeToStaffAuthSignals(
  listener: (signal: StaffAuthSignal) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const onCustomEvent = (event: Event) => {
    const signal = (event as CustomEvent<StaffAuthSignal>).detail;
    listener(signal);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOGOUT_PENDING_KEY) {
      if (event.newValue !== '1') logoutPendingInMemory = false;
      listener(event.newValue === '1' ? 'logout-pending' : 'logout-complete');
      return;
    }
    if (event.key === AUTH_METADATA_KEY) {
      let saved: string | null = null;
      try {
        saved = window.localStorage.getItem(AUTH_METADATA_KEY);
      } catch {
        saved = event.newValue;
      }
      const latest = saved ? parseMetadataSnapshot(saved) : null;
      if (
        latest &&
        metadataInMemory &&
        metadataIsOlder(latest.metadata, metadataInMemory.metadata)
      ) {
        listener('metadata-updated');
        return;
      }
      metadataInMemory = latest;
      listener('metadata-updated');
      return;
    }
    if (event.key === SESSION_INVALID_KEY) {
      sessionInvalidInMemory = event.newValue === '1';
      return;
    }
    const signal = event.newValue?.split(':', 1)[0] as StaffAuthSignal;
    if (
      event.key === AUTH_SIGNAL_KEY &&
      [
        'session-expired',
        'refresh-start',
        'refresh-success',
        'refresh-unavailable',
        'refresh-coordination-unavailable',
        'connection-unavailable',
        'session-active',
        'sessions-updated',
      ].includes(signal)
    ) {
      listener(signal);
    }
  };

  window.addEventListener(AUTH_SIGNAL_EVENT, onCustomEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(AUTH_SIGNAL_EVENT, onCustomEvent);
    window.removeEventListener('storage', onStorage);
  };
}
