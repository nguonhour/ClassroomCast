import type { StaffSessionRecord } from '@classroomcast/shared';
import { staffApiFetch } from '@/shared/lib/api-client';
import { publishStaffAuthSignal } from './auth-coordination';

export type ListStaffSessionsResult =
  { status: 'ok'; sessions: StaffSessionRecord[] } | { status: 'error' };

export type RevokeStaffSessionResult =
  | { status: 'ok' }
  | { status: 'current' }
  | { status: 'not_found' }
  | { status: 'error' };

function isSessionRecord(value: unknown): value is StaffSessionRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.createdAt === 'string' &&
    Number.isFinite(Date.parse(record.createdAt)) &&
    (record.lastUsedAt === null ||
      (typeof record.lastUsedAt === 'string' &&
        Number.isFinite(Date.parse(record.lastUsedAt)))) &&
    typeof record.expiresAt === 'string' &&
    Number.isFinite(Date.parse(record.expiresAt)) &&
    (record.revokedAt === null ||
      (typeof record.revokedAt === 'string' &&
        Number.isFinite(Date.parse(record.revokedAt)))) &&
    (record.status === 'active' ||
      record.status === 'expired' ||
      record.status === 'revoked') &&
    typeof record.isCurrent === 'boolean'
  );
}

export async function listStaffSessions(): Promise<ListStaffSessionsResult> {
  try {
    const response = await staffApiFetch('/auth/sessions');
    if (!response.ok) return { status: 'error' };
    const body: unknown = await response.json();
    if (!Array.isArray(body) || !body.every(isSessionRecord))
      return { status: 'error' };
    return { status: 'ok', sessions: body };
  } catch {
    return { status: 'error' };
  }
}

export async function revokeStaffSession(
  sessionId: string,
): Promise<RevokeStaffSessionResult> {
  try {
    const response = await staffApiFetch(
      `/auth/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' },
    );
    if (response.status === 204) {
      publishStaffAuthSignal('sessions-updated');
      return { status: 'ok' };
    }
    if (response.status === 409) return { status: 'current' };
    if (response.status === 404) return { status: 'not_found' };
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}
