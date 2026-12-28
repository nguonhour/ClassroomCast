import type {
  ApiErrorResponse,
  ApplyScopePolicyRequest,
  AuditLogResponse,
  CreatePolicyProfileRequest,
  EnforcementHealthResponse,
  PolicyOperationStatusResponse,
  PolicyProfileDetailResponse,
  PolicyProfileRecord,
  PolicyProfileStatus,
  PolicyProfileValidationErrorResponse,
  PolicyRuleValidationIssue,
  ReconcileScopePolicyRequest,
  RestoreScopePolicyRequest,
  ScopePolicyStatusResponse,
  UpdatePolicyProfileRequest,
} from '@classroomcast/shared';
import { staffApiFetch } from '@/shared/lib/api-client';

async function readJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function extractValidationError(
  body: unknown,
): PolicyProfileValidationErrorResponse | null {
  if (!body || typeof body !== 'object') return null;
  const candidate = body as Partial<PolicyProfileValidationErrorResponse>;
  if (
    candidate.code === 'INVALID_POLICY_RULES' &&
    Array.isArray(candidate.issues)
  ) {
    return {
      code: 'INVALID_POLICY_RULES',
      message:
        typeof candidate.message === 'string'
          ? candidate.message
          : 'Invalid website restriction rules',
      issues: candidate.issues,
    };
  }
  return null;
}

export type ListPolicyProfilesResult =
  | { status: 'ok'; profiles: PolicyProfileRecord[] }
  | { status: 'unauthorized' | 'forbidden' | 'error' };

export interface ListPolicyProfilesOptions {
  status?: PolicyProfileStatus;
  scopeId?: string;
}

/** Calls GET /api/policy-profiles (optionally filtered by status or scopeId). */
export async function listPolicyProfilesApi(
  options?: PolicyProfileStatus | ListPolicyProfilesOptions,
): Promise<ListPolicyProfilesResult> {
  try {
    const params = new URLSearchParams();
    if (typeof options === 'string') {
      params.set('status', options);
    } else if (options) {
      if (options.status) params.set('status', options.status);
      if (options.scopeId) params.set('scopeId', options.scopeId);
    }
    const qs = params.toString();
    const response = await staffApiFetch(
      `/policy-profiles${qs ? `?${qs}` : ''}`,
    );
    if (response.ok) {
      const data = await readJsonSafe<PolicyProfileRecord[]>(response);
      return { status: 'ok', profiles: Array.isArray(data) ? data : [] };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type GetPolicyProfileDetailResult =
  | { status: 'ok'; profile: PolicyProfileDetailResponse }
  | { status: 'unauthorized' | 'forbidden' | 'not_found' | 'error' };

/** Calls GET /api/policy-profiles/:id (optionally filtered by scopeId). */
export async function getPolicyProfileDetailApi(
  id: string,
  scopeId?: string,
): Promise<GetPolicyProfileDetailResult> {
  try {
    const query = scopeId ? `?scopeId=${encodeURIComponent(scopeId)}` : '';
    const response = await staffApiFetch(`/policy-profiles/${id}${query}`);
    if (response.ok) {
      const data = await readJsonSafe<PolicyProfileDetailResponse>(response);
      if (data) return { status: 'ok', profile: data };
      return { status: 'error' };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type SavePolicyProfileResult =
  | { status: 'ok'; profile: PolicyProfileRecord }
  | {
      status: 'validation_error';
      message: string;
      issues: PolicyRuleValidationIssue[];
    }
  | {
      status: 'unauthorized' | 'forbidden' | 'not_found' | 'archived' | 'error';
      message?: string;
    };

/** Calls POST /api/policy-profiles. */
export async function createPolicyProfileApi(
  input: CreatePolicyProfileRequest,
): Promise<SavePolicyProfileResult> {
  try {
    const response = await staffApiFetch('/policy-profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });

    if (response.ok) {
      const profile = await readJsonSafe<PolicyProfileRecord>(response);
      if (profile) return { status: 'ok', profile };
      return { status: 'error' };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) {
      const forbiddenBody = await readJsonSafe<ApiErrorResponse>(response);
      return {
        status: 'forbidden',
        message:
          typeof forbiddenBody?.message === 'string'
            ? forbiddenBody.message
            : undefined,
      };
    }

    const body = await readJsonSafe<ApiErrorResponse>(response);
    const validation = extractValidationError(body);
    if (response.status === 400 && validation) {
      return {
        status: 'validation_error',
        message: validation.message,
        issues: validation.issues,
      };
    }

    return {
      status: 'error',
      message: typeof body?.message === 'string' ? body.message : undefined,
    };
  } catch {
    return { status: 'error' };
  }
}

/** Calls PATCH /api/policy-profiles/:id (creates a new immutable PolicyVersion). */
export async function updatePolicyProfileApi(
  id: string,
  input: UpdatePolicyProfileRequest,
): Promise<SavePolicyProfileResult> {
  try {
    const response = await staffApiFetch(`/policy-profiles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });

    if (response.ok) {
      const profile = await readJsonSafe<PolicyProfileRecord>(response);
      if (profile) return { status: 'ok', profile };
      return { status: 'error' };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };

    const body = await readJsonSafe<ApiErrorResponse>(response);
    const validation = extractValidationError(body);
    if (response.status === 400 && validation) {
      return {
        status: 'validation_error',
        message: validation.message,
        issues: validation.issues,
      };
    }
    if (response.status === 409 && body?.code === 'PROFILE_ARCHIVED') {
      return {
        status: 'archived',
        message: typeof body.message === 'string' ? body.message : undefined,
      };
    }

    return {
      status: 'error',
      message: typeof body?.message === 'string' ? body.message : undefined,
    };
  } catch {
    return { status: 'error' };
  }
}

export type ArchivePolicyProfileResult =
  | { status: 'ok'; profile: PolicyProfileRecord }
  | {
      status:
        | 'unauthorized'
        | 'forbidden'
        | 'not_found'
        | 'already_archived'
        | 'error';
      message?: string;
    };

/** Calls POST /api/policy-profiles/:id/archive. */
export async function archivePolicyProfileApi(
  id: string,
): Promise<ArchivePolicyProfileResult> {
  try {
    const response = await staffApiFetch(`/policy-profiles/${id}/archive`, {
      method: 'POST',
    });

    if (response.ok) {
      const profile = await readJsonSafe<PolicyProfileRecord>(response);
      if (profile) return { status: 'ok', profile };
      return { status: 'error' };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };

    const body = await readJsonSafe<ApiErrorResponse>(response);
    if (response.status === 409 && body?.code === 'ALREADY_ARCHIVED') {
      return {
        status: 'already_archived',
        message: typeof body.message === 'string' ? body.message : undefined,
      };
    }
    return {
      status: 'error',
      message: typeof body?.message === 'string' ? body.message : undefined,
    };
  } catch {
    return { status: 'error' };
  }
}

export type ApprovePolicyVersionResult =
  | { status: 'ok' }
  | {
      status: 'unauthorized' | 'forbidden' | 'not_found' | 'error';
      message?: string;
    };

/**
 * Calls POST /api/policy-profiles/:id/scopes/:scopeId/versions/:versionId/approve
 * (NET role only, T16.63).
 */
export async function approvePolicyVersionApi(params: {
  profileId: string;
  scopeId: string;
  versionId: string;
}): Promise<ApprovePolicyVersionResult> {
  try {
    const response = await staffApiFetch(
      `/policy-profiles/${params.profileId}/scopes/${params.scopeId}/versions/${params.versionId}/approve`,
      { method: 'POST' },
    );
    if (response.ok) return { status: 'ok' };
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };
    const body = await readJsonSafe<ApiErrorResponse>(response);
    return {
      status: 'error',
      message: typeof body?.message === 'string' ? body.message : undefined,
    };
  } catch {
    return { status: 'error' };
  }
}

export type EnforcementHealthResult =
  | { status: 'ok'; health: EnforcementHealthResponse }
  | { status: 'unauthorized' | 'forbidden' | 'error' };

/** Calls GET /api/enforcement/health (200 when up, 503 when degraded/down). */
export async function getEnforcementHealthApi(): Promise<EnforcementHealthResult> {
  try {
    const response = await staffApiFetch('/enforcement/health');
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };

    const data = await readJsonSafe<EnforcementHealthResponse>(response);
    if (
      data &&
      (data.status === 'up' ||
        data.status === 'degraded' ||
        data.status === 'down')
    ) {
      return { status: 'ok', health: data };
    }
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type ScopePolicyStatusResult =
  | { status: 'ok'; data: ScopePolicyStatusResponse }
  | { status: 'unauthorized' | 'forbidden' | 'not_found' | 'error' };

/** Calls GET /api/scopes/:scopeId/status. */
export async function getScopePolicyStatusApi(
  scopeId: string,
): Promise<ScopePolicyStatusResult> {
  try {
    const response = await staffApiFetch(`/scopes/${scopeId}/status`);
    if (response.ok) {
      const data = await readJsonSafe<ScopePolicyStatusResponse>(response);
      if (data) return { status: 'ok', data };
      return { status: 'error' };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    if (response.status === 404) return { status: 'not_found' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type PolicyOperationResult =
  | { status: 'ok'; data: PolicyOperationStatusResponse }
  | {
      status:
        | 'unauthorized'
        | 'forbidden'
        | 'not_found'
        | 'conflict'
        | 'unavailable'
        | 'error';
      code?: string;
      message?: string;
    };

async function parseOperationResponse(
  response: Response,
): Promise<PolicyOperationResult> {
  if (response.ok) {
    const data = await readJsonSafe<PolicyOperationStatusResponse>(response);
    if (data) return { status: 'ok', data };
    return { status: 'error' };
  }
  if (response.status === 401) return { status: 'unauthorized' };
  if (response.status === 403) return { status: 'forbidden' };
  const body = await readJsonSafe<ApiErrorResponse>(response);
  const message = typeof body?.message === 'string' ? body.message : undefined;
  const code = typeof body?.code === 'string' ? body.code : undefined;

  if (response.status === 404) return { status: 'not_found', code, message };
  if (response.status === 409) return { status: 'conflict', code, message };
  if (response.status === 503) return { status: 'unavailable', code, message };
  return { status: 'error', code, message };
}

/** Calls POST /api/scopes/:scopeId/policy-operations. */
export async function applyScopePolicyApi(
  scopeId: string,
  input: ApplyScopePolicyRequest,
): Promise<PolicyOperationResult> {
  try {
    const response = await staffApiFetch(
      `/scopes/${scopeId}/policy-operations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    return parseOperationResponse(response);
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/scopes/:scopeId/restore. */
export async function restoreScopePolicyApi(
  scopeId: string,
  input: RestoreScopePolicyRequest = {},
): Promise<PolicyOperationResult> {
  try {
    const response = await staffApiFetch(`/scopes/${scopeId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseOperationResponse(response);
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/scopes/:scopeId/reconcile. */
export async function reconcileScopePolicyApi(
  scopeId: string,
  input: ReconcileScopePolicyRequest = {},
): Promise<PolicyOperationResult> {
  try {
    const response = await staffApiFetch(`/scopes/${scopeId}/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseOperationResponse(response);
  } catch {
    return { status: 'error' };
  }
}

export type NetAuditLogResult =
  | { status: 'ok'; data: AuditLogResponse }
  | { status: 'unauthorized' | 'forbidden' | 'error' };

/** Calls GET /api/audit-logs?limit=N for NET scoped audit history. */
export async function listNetAuditLogsApi(
  limit = 25,
): Promise<NetAuditLogResult> {
  try {
    const response = await staffApiFetch(`/audit-logs?limit=${limit}`);
    if (response.ok) {
      const data = await readJsonSafe<AuditLogResponse>(response);
      if (data && Array.isArray(data.entries)) {
        return { status: 'ok', data };
      }
      return { status: 'error' };
    }
    if (response.status === 401) return { status: 'unauthorized' };
    if (response.status === 403) return { status: 'forbidden' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}
