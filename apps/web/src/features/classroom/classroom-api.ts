import type {
  ApiErrorResponse,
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
import { apiFetch } from '@/shared/lib/api-client';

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

/** Calls GET /api/sessions (awaits backend T13.05). */
export async function listClassroomsApi(): Promise<ListClassroomsResult> {
  try {
    const response = await apiFetch('/sessions');
    if (response.ok) {
      const data = (await response.json()) as
        | ClassroomRecord[]
        | { sessions?: ClassroomRecord[]; items?: ClassroomRecord[] };
      const classrooms = Array.isArray(data)
        ? data
        : (data.sessions ?? data.items ?? []);
      return { status: 'ok', classrooms };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 404) return { status: 'not_implemented' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type GetClassroomResult =
  | { status: 'ok'; classroom: ClassroomRecord }
  | { status: 'unauthorized' | 'not_found' | 'error' };

/** Calls GET /api/sessions/:id (awaits backend T13.06). */
export async function getClassroomApi(id: string): Promise<GetClassroomResult> {
  try {
    const response = await apiFetch(`/sessions/${id}`);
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
      apiFetch('/scopes'),
      apiFetch('/policy-profiles'),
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

/** Calls POST /api/sessions (awaits backend T13.04). */
export async function createClassroomApi(
  input: CreateClassroomRequest,
): Promise<CreateClassroomResult> {
  try {
    const response = await apiFetch('/sessions', {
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
        : 'Could not create the class. Try again.';

    if (response.status === 409) {
      return { status: 'conflict', message };
    }
    return { status: 'error', message };
  } catch {
    return {
      status: 'error',
      message: 'Can’t reach the local ClassroomCast server. Try again.',
    };
  }
}

export type MutateClassroomResult =
  | { status: 'ok'; classroom: ClassroomRecord }
  | { status: 'unauthorized' | 'not_implemented' | 'error'; message?: string };

/** Calls PATCH /api/sessions/:id (awaits backend T13.07). */
export async function updateClassroomApi(
  id: string,
  patch: UpdateClassroomRequest,
): Promise<MutateClassroomResult> {
  try {
    const response = await apiFetch(`/sessions/${id}`, {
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
    if (response.status === 404) return { status: 'not_implemented' };
    const body = await readErrorBody(response);
    return {
      status: 'error',
      message: typeof body.message === 'string' ? body.message : undefined,
    };
  } catch {
    return { status: 'error' };
  }
}

/** Calls DELETE /api/sessions/:id (awaits backend T13.08). */
export async function cancelClassroomApi(
  id: string,
): Promise<'ok' | 'unauthorized' | 'not_implemented' | 'error'> {
  try {
    const response = await apiFetch(`/sessions/${id}`, { method: 'DELETE' });
    if (response.ok) return 'ok';
    if (response.status === 401) return 'unauthorized';
    if (response.status === 404) return 'not_implemented';
    return 'error';
  } catch {
    return 'error';
  }
}

/** Calls POST /api/sessions/:id/start (awaits backend T13.13). */
export async function startClassroomApi(
  id: string,
): Promise<MutateClassroomResult> {
  try {
    const response = await apiFetch(`/sessions/${id}/start`, {
      method: 'POST',
    });
    if (response.ok) {
      return {
        status: 'ok',
        classroom: (await response.json()) as ClassroomRecord,
      };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 404) return { status: 'not_implemented' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/sessions/:id/end (awaits backend T13.15). */
export async function endClassroomApi(
  id: string,
): Promise<MutateClassroomResult> {
  try {
    const response = await apiFetch(`/sessions/${id}/end`, {
      method: 'POST',
    });
    if (response.ok) {
      return {
        status: 'ok',
        classroom: (await response.json()) as ClassroomRecord,
      };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 404) return { status: 'not_implemented' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/sessions/:id/join-code/rotate (awaits backend join-code controller). */
export async function rotateJoinCodeApi(
  id: string,
): Promise<
  { status: 'ok'; code: string; expiresAt: string } | { status: 'error' }
> {
  try {
    const response = await apiFetch(`/sessions/${id}/join-code/rotate`, {
      method: 'POST',
    });
    if (response.ok) {
      const data = (await response.json()) as {
        code: string;
        expiresAt: string;
      };
      return { status: 'ok', code: data.code, expiresAt: data.expiresAt };
    }
    return { status: 'error' };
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
    const response = await apiFetch(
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
