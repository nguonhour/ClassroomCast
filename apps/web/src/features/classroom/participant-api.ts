import type {
  ApiErrorResponse,
  ParticipantAction,
  ParticipantActionErrorCode,
  ParticipantActionRequest,
  ParticipantActionResponse,
  ParticipantListResponse,
  ParticipantSummary,
  RevokeParticipantMediaRequest,
  RevokeParticipantMediaResponse,
} from '@classroomcast/shared';
import { staffApiFetch } from '@/shared/lib/api-client';

export type ListParticipantsResult =
  | { status: 'ok'; participants: ParticipantSummary[] }
  | { status: 'unauthorized' | 'forbidden' | 'not_found' | 'error' };

export type GetParticipantResult =
  | { status: 'ok'; participant: ParticipantSummary }
  | { status: 'unauthorized' | 'forbidden' | 'not_found' | 'error' };

export type PerformParticipantActionResult =
  | { status: 'ok'; response: ParticipantActionResponse }
  | { status: 'conflict'; code: ParticipantActionErrorCode }
  | { status: 'unauthorized' | 'forbidden' | 'not_found' | 'error' };

export type RevokeParticipantMediaResult =
  | { status: 'ok'; response: RevokeParticipantMediaResponse }
  | {
      status: 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'error';
    };

export function createParticipantOperationId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function readErrorBody(response: Response): Promise<ApiErrorResponse> {
  try {
    return (await response.json()) as ApiErrorResponse;
  } catch {
    return {};
  }
}

/**
 * Calls `GET /api/sessions/:id/participants` (T16.01, PR #53).
 * Reads every page (T21.03), so it returns every participant in the class,
 * oldest request first.
 */
export async function listParticipantsApi(
  classroomId: string,
): Promise<ListParticipantsResult> {
  try {
    const path = `/sessions/${encodeURIComponent(classroomId)}/participants`;
    // A guest who asks again while pages load can be on two of them.
    const participants = new Map<string, ParticipantSummary>();
    let cursor: string | null = null;
    do {
      const response: Response = await staffApiFetch(
        cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path,
      );
      if (response.status === 401) return { status: 'unauthorized' };
      if (response.status === 403) return { status: 'forbidden' };
      if (response.status === 404) return { status: 'not_found' };
      if (!response.ok) return { status: 'error' };
      const page = (await response.json()) as ParticipantListResponse;
      for (const participant of page.participants)
        participants.set(participant.participantId, participant);
      cursor = page.nextCursor;
    } while (cursor);
    return { status: 'ok', participants: [...participants.values()] };
  } catch {
    return { status: 'error' };
  }
}

/**
 * Calls `GET /api/sessions/:id/participants/:pid` (T16.02, PR #53).
 * Returns one participant's identity and current status without exposing credentials.
 */
export async function getParticipantApi(
  classroomId: string,
  participantId: string,
): Promise<GetParticipantResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${encodeURIComponent(classroomId)}/participants/${encodeURIComponent(participantId)}`,
    );

    if (response.ok) {
      const participant = (await response.json()) as ParticipantSummary;
      return { status: 'ok', participant };
    }

    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

/**
 * Calls `POST /api/sessions/:id/participants/:pid/actions` (T13.44–T13.45, T16.03–T16.04, PR #53).
 * Sends a stable `operationId` on REMOVE and BLOCK so retries are idempotent (BR06).
 */
export async function performParticipantActionApi(params: {
  classroomId: string;
  participantId: string;
  action: ParticipantAction;
  operationId?: string;
}): Promise<PerformParticipantActionResult> {
  const isRemovalOrBlock =
    params.action === 'REMOVE' || params.action === 'BLOCK';
  const payload: ParticipantActionRequest = isRemovalOrBlock
    ? {
        action: params.action,
        operationId: params.operationId ?? createParticipantOperationId(),
      }
    : { action: params.action };

  try {
    const response = await staffApiFetch(
      `/sessions/${encodeURIComponent(params.classroomId)}/participants/${encodeURIComponent(params.participantId)}/actions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );

    if (response.ok) {
      const data = (await response.json()) as ParticipantActionResponse;
      return { status: 'ok', response: data };
    }

    const body = await readErrorBody(response);
    const code = body.code as ParticipantActionErrorCode | undefined;

    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };
    if (response.status === 409 && code) {
      return { status: 'conflict', code };
    }
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

/**
 * Calls `POST /api/sessions/:id/participants/:pid/media/revoke` (T16.06–T16.08, PR #54).
 * Safely retries an unresolved media revocation and verifies LiveKit termination (D23, BR06).
 */
export async function revokeParticipantMediaApi(params: {
  classroomId: string;
  participantId: string;
  operationId?: string;
}): Promise<RevokeParticipantMediaResult> {
  const payload: RevokeParticipantMediaRequest = {
    operationId: params.operationId ?? createParticipantOperationId(),
  };

  try {
    const response = await staffApiFetch(
      `/sessions/${encodeURIComponent(params.classroomId)}/participants/${encodeURIComponent(params.participantId)}/media/revoke`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );

    if (response.ok) {
      const data = (await response.json()) as RevokeParticipantMediaResponse;
      return { status: 'ok', response: data };
    }

    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };
    if (response.status === 409) return { status: 'conflict' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}
