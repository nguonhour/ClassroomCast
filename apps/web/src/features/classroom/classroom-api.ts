import type {
  ApiErrorResponse,
  ClassroomListResponse,
  ClassroomRecord,
  CreateClassroomRequest,
  EnforcementScopeOption,
  ParticipantAction,
  ParticipantActionErrorCode,
  ParticipantActionRequest,
  ParticipantActionResponse,
  PolicyProfileOption,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import { staffApiFetch } from '@/shared/lib/api-client';

function mapStartConflictMessage(serverMessage?: string): string {
  const lower = (serverMessage ?? '').toLowerCase();
  if (lower.includes('restored')) {
    return en.classroom.detail.startConflicts.existingRestrictionsUnrestored;
  }
  if (lower.includes('restriction')) {
    return en.classroom.detail.startConflicts.restrictionsUnverified;
  }
  if (lower.includes('scope') || lower.includes('expiry')) {
    return en.classroom.detail.startConflicts.scopeOrCode;
  }
  return en.classroom.detail.startConflicts.invalidState;
}

function mapEndConflictMessage(): string {
  return en.classroom.detail.endConflicts.invalidState;
}

async function readErrorBody(response: Response): Promise<ApiErrorResponse> {
  try {
    return (await response.json()) as ApiErrorResponse;
  } catch {
    return {};
  }
}

export type ListClassroomsResult =
  | { status: 'ok'; classrooms: ClassroomRecord[] }
  | { status: 'unauthorized' }
  | { status: 'not_implemented' }
  | { status: 'error' };

/** Calls GET /api/sessions until it has every page (T21.03). */
export async function listClassroomsApi(): Promise<ListClassroomsResult> {
  try {
    const classrooms = new Map<string, ClassroomRecord>();
    let cursor: string | null = null;
    do {
      const response: Response = await staffApiFetch(
        cursor ? `/sessions?cursor=${encodeURIComponent(cursor)}` : '/sessions',
      );
      if (response.status === 401) return { status: 'unauthorized' };
      if (response.status === 404) return { status: 'not_implemented' };
      if (!response.ok) return { status: 'error' };
      const page = (await response.json()) as
        ClassroomListResponse | ClassroomRecord[];
      // An API from before T21.03 returns every class in one array.
      const paged = Array.isArray(page)
        ? { sessions: page, nextCursor: null }
        : page;
      for (const classroom of paged.sessions)
        classrooms.set(classroom.id, classroom);
      cursor = paged.nextCursor;
    } while (cursor);
    return { status: 'ok', classrooms: [...classrooms.values()] };
  } catch {
    return { status: 'error' };
  }
}

export type GetClassroomResult =
  | { status: 'ok'; classroom: ClassroomRecord }
  | { status: 'unauthorized' | 'not_found' | 'error' };

/** Calls GET /api/sessions/:id. */
export async function getClassroomApi(id: string): Promise<GetClassroomResult> {
  try {
    const response = await staffApiFetch(`/sessions/${id}`);
    if (response.ok) {
      const classroom = (await response.json()) as ClassroomRecord;
      return { status: 'ok', classroom };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 404) return { status: 'not_found' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type ClassroomOptionsResult =
  | {
      status: 'ok';
      scopes: EnforcementScopeOption[];
      profiles: PolicyProfileOption[];
    }
  | { status: 'not_implemented' | 'error' };

/** Loads scopes and policy profiles from the API if endpoints are present. */
export async function listClassroomOptionsApi(): Promise<ClassroomOptionsResult> {
  try {
    const [scopesRes, profilesRes] = await Promise.all([
      staffApiFetch('/scopes'),
      staffApiFetch('/policy-profiles'),
    ]);
    if (scopesRes.status === 404 || profilesRes.status === 404) {
      return { status: 'not_implemented' };
    }
    if (!scopesRes.ok || !profilesRes.ok) {
      return { status: 'error' };
    }
    const scopes = (await scopesRes.json()) as EnforcementScopeOption[];
    const profiles = (await profilesRes.json()) as PolicyProfileOption[];
    return {
      status: 'ok',
      scopes: Array.isArray(scopes) ? scopes : [],
      profiles: Array.isArray(profiles) ? profiles : [],
    };
  } catch {
    return { status: 'error' };
  }
}

export type CreateClassroomResult =
  | { status: 'ok'; classroom: ClassroomRecord }
  | { status: 'conflict'; message: string }
  | { status: 'not_implemented' }
  | { status: 'unauthorized' }
  | { status: 'error'; message: string };

/** Calls POST /api/sessions. */
export async function createClassroomApi(
  input: CreateClassroomRequest,
): Promise<CreateClassroomResult> {
  try {
    const response = await staffApiFetch('/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });

    if (response.ok) {
      const classroom = (await response.json()) as ClassroomRecord;
      return { status: 'ok', classroom };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 404) return { status: 'not_implemented' };

    const body = await readErrorBody(response);
    const message =
      typeof body.message === 'string'
        ? body.message
        : en.classroom.actionErrorNote;

    if (response.status === 409) {
      return { status: 'conflict', message };
    }
    return { status: 'error', message };
  } catch {
    return {
      status: 'error',
      message: en.classroom.apiErrorBody,
    };
  }
}

export type MutateClassroomResult =
  | { status: 'ok'; classroom: ClassroomRecord }
  | {
      status:
        'unauthorized' | 'not_found' | 'conflict' | 'not_implemented' | 'error';
      message?: string;
    };

/** Calls PATCH /api/sessions/:id. */
export async function updateClassroomApi(
  id: string,
  patch: UpdateClassroomRequest,
): Promise<MutateClassroomResult> {
  try {
    const response = await staffApiFetch(`/sessions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (response.ok) {
      return {
        status: 'ok',
        classroom: (await response.json()) as ClassroomRecord,
      };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    const body = await readErrorBody(response);
    const message = typeof body.message === 'string' ? body.message : undefined;
    if (response.status === 404) return { status: 'not_found', message };
    return { status: 'error', message };
  } catch {
    return { status: 'error' };
  }
}

export type CancelClassroomResult =
  | { status: 'ok' }
  | { status: 'unauthorized' | 'not_found' | 'error'; message?: string };

/** Calls DELETE /api/sessions/:id. */
export async function cancelClassroomApi(
  id: string,
): Promise<CancelClassroomResult> {
  try {
    const response = await staffApiFetch(`/sessions/${id}`, {
      method: 'DELETE',
    });
    if (response.ok) return { status: 'ok' };
    if (response.status === 401) return { status: 'unauthorized' };
    const body = await readErrorBody(response);
    const message = typeof body.message === 'string' ? body.message : undefined;
    if (response.status === 404) return { status: 'not_found', message };
    return { status: 'error', message };
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/sessions/:id/start. */
export async function startClassroomApi(
  id: string,
): Promise<MutateClassroomResult> {
  try {
    const response = await staffApiFetch(`/sessions/${id}/start`, {
      method: 'POST',
    });
    if (response.ok) {
      return {
        status: 'ok',
        classroom: (await response.json()) as ClassroomRecord,
      };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    const body = await readErrorBody(response);
    const serverMessage =
      typeof body.message === 'string' ? body.message : undefined;
    if (response.status === 404) {
      return { status: 'not_found', message: serverMessage };
    }
    if (response.status === 409) {
      return {
        status: 'conflict',
        message: mapStartConflictMessage(serverMessage),
      };
    }
    return { status: 'error', message: serverMessage };
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/sessions/:id/end (also used to retry ENDING closure). */
export async function endClassroomApi(
  id: string,
): Promise<MutateClassroomResult> {
  try {
    const response = await staffApiFetch(`/sessions/${id}/end`, {
      method: 'POST',
    });
    if (response.ok) {
      return {
        status: 'ok',
        classroom: (await response.json()) as ClassroomRecord,
      };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    const body = await readErrorBody(response);
    const serverMessage =
      typeof body.message === 'string' ? body.message : undefined;
    if (response.status === 404) {
      return { status: 'not_found', message: serverMessage };
    }
    if (response.status === 409) {
      return {
        status: 'conflict',
        message: mapEndConflictMessage(),
      };
    }
    return { status: 'error', message: serverMessage };
  } catch {
    return { status: 'error' };
  }
}

export type RotateJoinCodeResult =
  | { status: 'ok'; code: string; expiresAt: string }
  | { status: 'unauthorized' | 'not_found' | 'error'; message?: string };

/** Calls POST /api/sessions/:id/join-code/rotate. */
export async function rotateJoinCodeApi(
  id: string,
): Promise<RotateJoinCodeResult> {
  try {
    const response = await staffApiFetch(`/sessions/${id}/join-code/rotate`, {
      method: 'POST',
    });
    if (response.ok) {
      const data = (await response.json()) as {
        code: string;
        expiresAt: string;
      };
      return { status: 'ok', code: data.code, expiresAt: data.expiresAt };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    const body = await readErrorBody(response);
    const message = typeof body.message === 'string' ? body.message : undefined;
    if (response.status === 404) return { status: 'not_found', message };
    return { status: 'error', message };
  } catch {
    return { status: 'error' };
  }
}

export type ParticipantDecisionResult =
  | { status: 'ok'; response: ParticipantActionResponse }
  | { status: 'conflict'; code: ParticipantActionErrorCode }
  | { status: 'unauthorized' | 'forbidden' | 'not_found' | 'error' };

/**
 * LIVE BACKEND ENDPOINT (merged in #25 — ParticipantActionController):
 * POST /api/sessions/:id/participants/:pid/actions (T13.64 Approve, T13.65 Reject).
 */
export async function decideParticipantApi(params: {
  classroomId: string;
  participantId: string;
  action: ParticipantAction;
}): Promise<ParticipantDecisionResult> {
  const payload: ParticipantActionRequest = { action: params.action };

  try {
    const response = await staffApiFetch(
      `/sessions/${params.classroomId}/participants/${params.participantId}/actions`,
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
