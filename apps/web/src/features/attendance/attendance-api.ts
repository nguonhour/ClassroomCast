import type {
  AddRosterEntryRequest,
  AttendanceErrorCode,
  AttendanceResponse,
  CorrectAttendanceRequest,
  EditRosterEntryRequest,
  RosterEntry,
  RosterErrorCode,
  RosterImportMode,
  RosterImportResponse,
  RosterListResponse,
  StudentAttendance,
} from '@classroomcast/shared';
import { staffApiFetch } from '@/shared/lib/api-client';

interface ApiErrorBody {
  code?: string;
  message?: string;
}

async function readJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export type RosterApiErrorResult = {
  status:
    | 'unauthorized'
    | 'forbidden'
    | 'not_found'
    | 'conflict'
    | 'bad_request'
    | 'too_large'
    | 'error';
  code?: RosterErrorCode;
  message?: string;
};

export type AttendanceApiErrorResult = {
  status:
    | 'unauthorized'
    | 'forbidden'
    | 'not_found'
    | 'conflict'
    | 'bad_request'
    | 'error';
  code?: AttendanceErrorCode;
  message?: string;
};

async function mapRosterError(
  response: Response,
): Promise<RosterApiErrorResult> {
  if (response.status === 401) return { status: 'unauthorized' };
  if (response.status === 413) return { status: 'too_large' };
  const body = await readJsonSafe<ApiErrorBody>(response);
  const code = body?.code as RosterErrorCode | undefined;
  const message = typeof body?.message === 'string' ? body.message : undefined;
  if (response.status === 403) return { status: 'forbidden', code, message };
  if (response.status === 404) return { status: 'not_found', code, message };
  if (response.status === 409) return { status: 'conflict', code, message };
  if (response.status === 400) return { status: 'bad_request', code, message };
  return { status: 'error', code, message };
}

async function mapAttendanceError(
  response: Response,
): Promise<AttendanceApiErrorResult> {
  if (response.status === 401) return { status: 'unauthorized' };
  const body = await readJsonSafe<ApiErrorBody>(response);
  const code = body?.code as AttendanceErrorCode | undefined;
  const message = typeof body?.message === 'string' ? body.message : undefined;
  if (response.status === 403) return { status: 'forbidden', code, message };
  if (response.status === 404) return { status: 'not_found', code, message };
  if (response.status === 409) return { status: 'conflict', code, message };
  if (response.status === 400) return { status: 'bad_request', code, message };
  return { status: 'error', code, message };
}

export type ListRosterResult =
  { status: 'ok'; entries: RosterEntry[] } | RosterApiErrorResult;

/** Calls GET /api/sessions/:id/roster. */
export async function listRosterApi(
  classroomId: string,
): Promise<ListRosterResult> {
  try {
    const response = await staffApiFetch(`/sessions/${classroomId}/roster`);
    if (response.ok) {
      const data = await readJsonSafe<RosterListResponse>(response);
      return { status: 'ok', entries: data?.entries ?? [] };
    }
    return mapRosterError(response);
  } catch {
    return { status: 'error' };
  }
}

export type MutateRosterEntryResult =
  { status: 'ok'; entry: RosterEntry } | RosterApiErrorResult;

/** Calls POST /api/sessions/:id/roster. */
export async function addRosterEntryApi(
  classroomId: string,
  input: AddRosterEntryRequest,
): Promise<MutateRosterEntryResult> {
  try {
    const response = await staffApiFetch(`/sessions/${classroomId}/roster`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (response.ok) {
      const entry = await readJsonSafe<RosterEntry>(response);
      if (entry) return { status: 'ok', entry };
      return { status: 'error' };
    }
    return mapRosterError(response);
  } catch {
    return { status: 'error' };
  }
}

/** Calls PATCH /api/sessions/:id/roster/:entryId. */
export async function editRosterEntryApi(
  classroomId: string,
  entryId: string,
  input: EditRosterEntryRequest,
): Promise<MutateRosterEntryResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${classroomId}/roster/${entryId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    if (response.ok) {
      const entry = await readJsonSafe<RosterEntry>(response);
      if (entry) return { status: 'ok', entry };
      return { status: 'error' };
    }
    return mapRosterError(response);
  } catch {
    return { status: 'error' };
  }
}

export type RemoveRosterEntryResult = { status: 'ok' } | RosterApiErrorResult;

/** Calls DELETE /api/sessions/:id/roster/:entryId. */
export async function removeRosterEntryApi(
  classroomId: string,
  entryId: string,
): Promise<RemoveRosterEntryResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${classroomId}/roster/${entryId}`,
      { method: 'DELETE' },
    );
    if (response.ok) return { status: 'ok' };
    return mapRosterError(response);
  } catch {
    return { status: 'error' };
  }
}

export type ImportRosterCsvResult =
  { status: 'ok'; result: RosterImportResponse } | RosterApiErrorResult;

/** Calls POST /api/sessions/:id/roster/import (multipart/form-data). */
export async function importRosterCsvApi(
  classroomId: string,
  params: { file: File; mode: RosterImportMode; dryRun: boolean },
): Promise<ImportRosterCsvResult> {
  try {
    const form = new FormData();
    form.append('file', params.file);
    form.append('mode', params.mode);
    form.append('dryRun', String(params.dryRun));

    const response = await staffApiFetch(
      `/sessions/${classroomId}/roster/import`,
      {
        method: 'POST',
        body: form,
      },
    );
    if (response.ok) {
      const result = await readJsonSafe<RosterImportResponse>(response);
      if (result) return { status: 'ok', result };
      return { status: 'error' };
    }
    return mapRosterError(response);
  } catch {
    return { status: 'error' };
  }
}

export type GetAttendanceResult =
  { status: 'ok'; attendance: AttendanceResponse } | AttendanceApiErrorResult;

/** Calls GET /api/sessions/:id/attendance. */
export async function getAttendanceApi(
  classroomId: string,
): Promise<GetAttendanceResult> {
  try {
    const response = await staffApiFetch(`/sessions/${classroomId}/attendance`);
    if (response.ok) {
      const attendance = await readJsonSafe<AttendanceResponse>(response);
      if (attendance) return { status: 'ok', attendance };
      return { status: 'error' };
    }
    return mapAttendanceError(response);
  } catch {
    return { status: 'error' };
  }
}

/** Calls POST /api/sessions/:id/attendance/finalise. */
export async function finaliseAttendanceApi(
  classroomId: string,
): Promise<GetAttendanceResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${classroomId}/attendance/finalise`,
      { method: 'POST' },
    );
    if (response.ok) {
      const attendance = await readJsonSafe<AttendanceResponse>(response);
      if (attendance) return { status: 'ok', attendance };
      return { status: 'error' };
    }
    return mapAttendanceError(response);
  } catch {
    return { status: 'error' };
  }
}

export type MutateStudentAttendanceResult =
  { status: 'ok'; student: StudentAttendance } | AttendanceApiErrorResult;

/** Calls POST /api/sessions/:id/attendance/:entryId/match. */
export async function matchAttendanceApi(
  classroomId: string,
  entryId: string,
  participantId: string,
): Promise<MutateStudentAttendanceResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${classroomId}/attendance/${entryId}/match`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId }),
      },
    );
    if (response.ok) {
      const student = await readJsonSafe<StudentAttendance>(response);
      if (student) return { status: 'ok', student };
      return { status: 'error' };
    }
    return mapAttendanceError(response);
  } catch {
    return { status: 'error' };
  }
}

/** Calls PUT /api/sessions/:id/attendance/:entryId/correction. */
export async function correctAttendanceApi(
  classroomId: string,
  entryId: string,
  input: CorrectAttendanceRequest,
): Promise<MutateStudentAttendanceResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${classroomId}/attendance/${entryId}/correction`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    if (response.ok) {
      const student = await readJsonSafe<StudentAttendance>(response);
      if (student) return { status: 'ok', student };
      return { status: 'error' };
    }
    return mapAttendanceError(response);
  } catch {
    return { status: 'error' };
  }
}

/** Calls DELETE /api/sessions/:id/attendance/:entryId/correction. */
export async function undoAttendanceCorrectionApi(
  classroomId: string,
  entryId: string,
): Promise<MutateStudentAttendanceResult> {
  try {
    const response = await staffApiFetch(
      `/sessions/${classroomId}/attendance/${entryId}/correction`,
      { method: 'DELETE' },
    );
    if (response.ok) {
      const student = await readJsonSafe<StudentAttendance>(response);
      if (student) return { status: 'ok', student };
      return { status: 'error' };
    }
    return mapAttendanceError(response);
  } catch {
    return { status: 'error' };
  }
}
