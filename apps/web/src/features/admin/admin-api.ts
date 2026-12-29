import type {
  ApiErrorResponse,
  AppSettingsResponse,
  AssignStaffRolesRequest,
  AuditLogResponse,
  CreatedStaffRecord,
  CreateStaffRequest,
  HealthResponse,
  StaffAccountRecord,
  UpdateAppSettingsRequest,
  UpdateStaffRequest,
} from '@classroomcast/shared';
import { apiFetch, staffApiFetch } from '@/shared/lib/api-client';

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly serverMessage: string | null;

  constructor(status: number, code: string, serverMessage: string | null) {
    super(serverMessage ?? code);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
    this.serverMessage = serverMessage;
  }
}

async function readJsonSafely(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function extractErrorDetails(body: unknown): {
  code: string;
  message: string | null;
} {
  if (!body || typeof body !== 'object') {
    return { code: 'HTTP_ERROR', message: null };
  }
  const errorBody = body as ApiErrorResponse;
  const code =
    typeof errorBody.code === 'string' && errorBody.code.length > 0
      ? errorBody.code
      : 'HTTP_ERROR';
  const message =
    typeof errorBody.message === 'string'
      ? errorBody.message
      : Array.isArray(errorBody.message)
        ? errorBody.message.join(' ')
        : null;
  return { code, message };
}

async function parseAdminResponse<T>(response: Response): Promise<T> {
  const body = await readJsonSafely(response);
  if (!response.ok) {
    const { code, message } = extractErrorDetails(body);
    throw new AdminApiError(response.status, code, message);
  }
  return body as T;
}

export async function listStaffApi(): Promise<StaffAccountRecord[]> {
  const response = await staffApiFetch('/admin/staff');
  return parseAdminResponse<StaffAccountRecord[]>(response);
}

export async function createStaffApi(
  input: CreateStaffRequest,
): Promise<CreatedStaffRecord> {
  const response = await staffApiFetch('/admin/staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseAdminResponse<CreatedStaffRecord>(response);
}

export async function updateStaffApi(
  id: string,
  input: UpdateStaffRequest,
): Promise<StaffAccountRecord> {
  const response = await staffApiFetch(
    `/admin/staff/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  return parseAdminResponse<StaffAccountRecord>(response);
}

export async function disableStaffApi(id: string): Promise<StaffAccountRecord> {
  const response = await staffApiFetch(
    `/admin/staff/${encodeURIComponent(id)}/disable`,
    {
      method: 'POST',
    },
  );
  return parseAdminResponse<StaffAccountRecord>(response);
}

export async function assignStaffRolesApi(
  id: string,
  input: AssignStaffRolesRequest,
): Promise<StaffAccountRecord> {
  const response = await staffApiFetch(
    `/admin/staff/${encodeURIComponent(id)}/roles`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  return parseAdminResponse<StaffAccountRecord>(response);
}

export async function getAppSettingsApi(): Promise<AppSettingsResponse> {
  const response = await staffApiFetch('/settings');
  return parseAdminResponse<AppSettingsResponse>(response);
}

export async function updateAppSettingsApi(
  input: UpdateAppSettingsRequest,
): Promise<AppSettingsResponse> {
  const response = await staffApiFetch('/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseAdminResponse<AppSettingsResponse>(response);
}

export async function listAuditLogsApi(params?: {
  limit?: number;
  cursor?: string;
}): Promise<AuditLogResponse> {
  const search = new URLSearchParams();
  if (params?.limit !== undefined) {
    search.set('limit', String(params.limit));
  }
  if (params?.cursor) {
    search.set('cursor', params.cursor);
  }
  const query = search.toString();
  const path = query ? `/audit-logs?${query}` : '/audit-logs';
  const response = await staffApiFetch(path);
  return parseAdminResponse<AuditLogResponse>(response);
}

export async function getSystemHealthApi(): Promise<HealthResponse> {
  const response = await apiFetch('/health');
  const body = await readJsonSafely(response);
  if (
    body &&
    typeof body === 'object' &&
    'status' in body &&
    'checks' in body
  ) {
    return body as HealthResponse;
  }
  const { code, message } = extractErrorDetails(body);
  throw new AdminApiError(response.status, code, message);
}
