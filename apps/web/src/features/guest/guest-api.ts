import type {
  AdmissionStatusResponse,
  ApiErrorResponse,
  ClassState,
  IssuePolicyProbeRequest,
  JoinErrorCode,
  JoinRequest,
  JoinResponse,
  ParticipantSessionResponse,
  PolicyProbeChallengeResponse,
  PolicyProbeResultRequest,
  StudentAdmissionErrorCode,
} from '@classroomcast/shared';
import { apiFetch } from '@/shared/lib/api-client';

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as ApiErrorResponse;
    return typeof body.code === 'string' ? body.code : undefined;
  } catch {
    return undefined;
  }
}

export type JoinClassroomResult =
  | { status: 'ok'; data: JoinResponse }
  | { status: 'rejected'; code: JoinErrorCode }
  | { status: 'rate_limited' }
  | { status: 'unavailable' };

const JOIN_ERROR_CODES: ReadonlySet<string> = new Set<JoinErrorCode>([
  'INVALID_REQUEST',
  'INVALID_NAME',
  'INVALID_REFERENCE',
  'CODE_NOT_FOUND',
  'CODE_EXPIRED',
  'CLASS_ENDED',
  'CLASS_FULL',
  'BLOCKED',
]);

/**
 * LIVE BACKEND ENDPOINT (`StudentAdmissionController`):
 * `POST /api/sessions/join` — sets the `student_pending` HttpOnly cookie.
 */
export async function joinClassroomApi(
  input: JoinRequest,
): Promise<JoinClassroomResult> {
  try {
    const response = await apiFetch('/sessions/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });

    if (response.ok) {
      const data = (await response.json()) as JoinResponse;
      return { status: 'ok', data };
    }

    if (response.status === 429) {
      return { status: 'rate_limited' };
    }

    const code = await readErrorCode(response);
    if (code && JOIN_ERROR_CODES.has(code)) {
      return { status: 'rejected', code: code as JoinErrorCode };
    }

    if (response.status === 404) {
      return { status: 'rejected', code: 'CODE_NOT_FOUND' };
    }
    if (response.status === 400) {
      return { status: 'rejected', code: 'INVALID_REQUEST' };
    }

    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

export type AdmissionStatusResult =
  | { status: 'ok'; data: AdmissionStatusResponse }
  | { status: 'credential_required' }
  | { status: 'not_found' }
  | { status: 'invalid_request' }
  | { status: 'unavailable' };

/**
 * LIVE BACKEND ENDPOINT (`StudentAdmissionController`):
 * `GET /api/sessions/:id/admission` — reads this browser's admission status.
 */
export async function getAdmissionStatusApi(
  classroomSessionId: string,
): Promise<AdmissionStatusResult> {
  try {
    const response = await apiFetch(
      `/sessions/${encodeURIComponent(classroomSessionId)}/admission`,
    );

    if (response.ok) {
      const data = (await response.json()) as AdmissionStatusResponse;
      return { status: 'ok', data };
    }

    const code = (await readErrorCode(response)) as
      StudentAdmissionErrorCode | undefined;

    if (response.status === 401 || code === 'CREDENTIAL_REQUIRED') {
      return { status: 'credential_required' };
    }
    if (response.status === 404 || code === 'NOT_FOUND') {
      return { status: 'not_found' };
    }
    if (response.status === 400 || code === 'INVALID_REQUEST') {
      return { status: 'invalid_request' };
    }

    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

export type ExchangeParticipantSessionResult =
  | { status: 'ok'; data: ParticipantSessionResponse }
  | { status: 'credential_required' }
  | { status: 'not_found' }
  | { status: 'not_admitted' }
  | { status: 'unavailable' };

/**
 * LIVE BACKEND ENDPOINT (`StudentAdmissionController`):
 * `POST /api/sessions/:id/participant-session` — exchanges `student_pending`
 * for the admitted `student_session` cookie.
 */
export async function exchangeParticipantSessionApi(
  classroomSessionId: string,
): Promise<ExchangeParticipantSessionResult> {
  try {
    const response = await apiFetch(
      `/sessions/${encodeURIComponent(classroomSessionId)}/participant-session`,
      { method: 'POST' },
    );

    if (response.ok) {
      const data = (await response.json()) as ParticipantSessionResponse;
      return { status: 'ok', data };
    }

    const code = (await readErrorCode(response)) as
      StudentAdmissionErrorCode | undefined;

    if (response.status === 401 || code === 'CREDENTIAL_REQUIRED') {
      return { status: 'credential_required' };
    }
    if (response.status === 404 || code === 'NOT_FOUND') {
      return { status: 'not_found' };
    }
    if (response.status === 409 || code === 'NOT_ADMITTED') {
      return { status: 'not_admitted' };
    }

    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

/**
 * Generates a RFC 4122 UUID v4 for `JoinRequest.requestKey` (T13.49 / T13.57).
 */
export function createJoinRequestKey(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface GuestJoinMetadata {
  displayName: string;
  requestedAt: string;
  classState: ClassState;
}

const ACTIVE_CLASS = 'classroomcast.guest.active';

export function activeGuestClass(): string | null {
  try {
    return window.sessionStorage.getItem(ACTIVE_CLASS);
  } catch {
    return null;
  }
}

export function rememberGuestClass(id: string | null) {
  try {
    if (id) window.sessionStorage.setItem(ACTIVE_CLASS, id);
    else window.sessionStorage.removeItem(ACTIVE_CLASS);
  } catch {
    // The admission cookie still works on the direct class URL.
  }
}

const META_PREFIX = 'classroomcast.guest.meta.';

/**
 * Stores non-sensitive display metadata (displayName, requestedAt) for the
 * current browser tab so reloading `/join/:id/waiting` keeps showing the
 * student's name while live status is fetched from the server cookie.
 */
export function saveGuestJoinMetadata(
  classroomSessionId: string,
  meta: GuestJoinMetadata,
): void {
  rememberGuestClass(classroomSessionId);
  try {
    window.sessionStorage.setItem(
      `${META_PREFIX}${classroomSessionId}`,
      JSON.stringify(meta),
    );
  } catch {
    // Ignore storage unavailability; live status still works via HttpOnly cookie.
  }
}

export function loadGuestJoinMetadata(
  classroomSessionId: string,
): GuestJoinMetadata | null {
  try {
    const raw = window.sessionStorage.getItem(
      `${META_PREFIX}${classroomSessionId}`,
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestJoinMetadata>;
    if (typeof parsed.displayName !== 'string') return null;
    return {
      displayName: parsed.displayName,
      requestedAt:
        typeof parsed.requestedAt === 'string' ? parsed.requestedAt : '',
      classState:
        parsed.classState === 'OPEN' ||
        parsed.classState === 'ENDED' ||
        parsed.classState === 'NOT_STARTED'
          ? parsed.classState
          : 'NOT_STARTED',
    };
  } catch {
    return null;
  }
}

export function formatGuestTime24(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * LIVE BACKEND ENDPOINT (`AffectedClientProbeController`, T16.82):
 * `POST /api/sessions/:id/policy-probes` — asks for this device's one-time
 * probe hostname. Returns `null` on any refusal; the probe is best effort.
 */
export async function issuePolicyProbeApi(
  classroomSessionId: string,
  input: IssuePolicyProbeRequest,
): Promise<PolicyProbeChallengeResponse | null> {
  try {
    const response = await apiFetch(
      `/sessions/${encodeURIComponent(classroomSessionId)}/policy-probes`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    if (!response.ok) return null;
    return (await response.json()) as PolicyProbeChallengeResponse;
  } catch {
    return null;
  }
}

/**
 * LIVE BACKEND ENDPOINT (`AffectedClientProbeController`, T16.82):
 * `POST /api/sessions/:id/policy-probes/:probeId/result` — reports what this
 * browser saw. The server treats the report as untrusted.
 */
export async function reportPolicyProbeApi(
  classroomSessionId: string,
  probeId: string,
  input: PolicyProbeResultRequest,
): Promise<boolean> {
  try {
    const response = await apiFetch(
      `/sessions/${encodeURIComponent(classroomSessionId)}/policy-probes/${encodeURIComponent(probeId)}/result`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}
