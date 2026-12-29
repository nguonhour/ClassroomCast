import type {
  AttendanceResponse,
  AttendanceStatus,
  RosterImportRowError,
} from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import type { StatusTone } from '@/shared/ui';

/** Uppercase 2–4 letters, a dash, and 3 digits, e.g. `WPA-051` (CR-01 / D32). */
export const STUDENT_REFERENCE_PATTERN = /^[A-Z]{2,4}-[0-9]{3}$/;

export const MAX_ROSTER_NAME_LENGTH = 200;
export const MAX_CSV_BYTES = 200_000;
export const MIN_CORRECTION_REASON_LENGTH = 10;
export const MAX_CORRECTION_REASON_LENGTH = 500;

export function normalizeStudentReference(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidStudentReference(raw: string): boolean {
  const normalized = normalizeStudentReference(raw);
  if (!normalized) return true;
  return STUDENT_REFERENCE_PATTERN.test(normalized);
}

export function getAttendanceStatusDisplay(status: AttendanceStatus): {
  label: string;
  tone: StatusTone;
} {
  switch (status) {
    case 'PRESENT':
      return { label: en.attendance.status.present, tone: 'success' };
    case 'LATE':
      return { label: en.attendance.status.late, tone: 'warning' };
    case 'ABSENT':
      return { label: en.attendance.status.absent, tone: 'danger' };
    case 'PENDING':
    default:
      return { label: en.attendance.status.pending, tone: 'neutral' };
  }
}

export function formatRosterImportRowError(
  error: RosterImportRowError,
): string {
  switch (error) {
    case 'NAME_REQUIRED':
      return en.attendance.import.rowErrors.nameRequired;
    case 'INVALID_NAME':
      return en.attendance.import.rowErrors.invalidName;
    case 'INVALID_REFERENCE':
      return en.attendance.import.rowErrors.invalidReference;
    case 'REPEATED_IN_FILE':
      return en.attendance.import.rowErrors.repeatedInFile;
  }
}

export interface AttendanceSummary {
  expected: number;
  present: number;
  late: number;
  pending: number;
  absent: number;
  corrected: number;
  waiting: number;
  unmatched: number;
  ratePercent: number;
}

export function computeAttendanceSummary(
  attendance: AttendanceResponse,
): AttendanceSummary {
  let present = 0;
  let late = 0;
  let pending = 0;
  let absent = 0;
  let corrected = 0;
  let waiting = 0;

  for (const student of attendance.students) {
    if (student.status === 'PRESENT') present += 1;
    else if (student.status === 'LATE') late += 1;
    else if (student.status === 'PENDING') pending += 1;
    else if (student.status === 'ABSENT') absent += 1;
    if (student.correction) corrected += 1;
    if (student.waiting) waiting += 1;
  }

  const expected = attendance.students.length;
  const ratePercent =
    expected > 0 ? Math.round(((present + late) * 100) / expected) : 0;

  return {
    expected,
    present,
    late,
    pending,
    absent,
    corrected,
    waiting,
    unmatched: attendance.unmatched.length,
    ratePercent,
  };
}

/** 24-hour HH:MM format per SKILL.md §3. */
export function formatAttendanceTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
