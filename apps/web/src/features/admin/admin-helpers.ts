import type { AuditLogEntry } from '@classroomcast/shared';
import type { StatusTone } from '@/shared/ui';

export type AuditArea = 'all' | 'accounts' | 'classes' | 'profiles' | 'network';

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Formats an ISO timestamp as `30 Nov 2026 · 08:02` (24-hour, no seconds). */
export function formatAdminDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.getDate();
  const month = MONTHS_SHORT[date.getMonth()];
  const year = date.getFullYear();
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  return `${day} ${month} ${year} · ${hours}:${minutes}`;
}

/**
 * Formats an ISO timestamp with seconds for the audit log only (SKILL.md §3):
 * `30 Nov 2026` and `08:02:14`.
 */
export function formatAuditTimestamp(iso: string): {
  date: string;
  time: string;
  full: string;
} {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { date: iso, time: '', full: iso };
  }
  const day = date.getDate();
  const month = MONTHS_SHORT[date.getMonth()];
  const year = date.getFullYear();
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  const formattedDate = `${day} ${month} ${year}`;
  const formattedTime = `${hours}:${minutes}:${seconds}`;
  return {
    date: formattedDate,
    time: formattedTime,
    full: `${formattedDate} · ${formattedTime}`,
  };
}

export function classifyAuditArea(action: string): Exclude<AuditArea, 'all'> {
  const upper = action.toUpperCase();
  if (
    upper.includes('POLICY_PROFILE') ||
    upper.includes('RESTRICTION_PROFILE') ||
    upper.startsWith('PROFILE_') ||
    upper.includes('POLICY_VERSION')
  ) {
    return 'profiles';
  }
  if (
    upper.startsWith('POLICY_') ||
    upper.startsWith('ENFORCEMENT_') ||
    upper.startsWith('NETWORK_') ||
    upper.startsWith('SCOPE_') ||
    upper.includes('LEASE') ||
    upper.includes('RESTORE') ||
    upper.includes('RECONCILE')
  ) {
    return 'network';
  }
  if (
    upper.startsWith('STAFF_') ||
    upper.startsWith('AUTH_') ||
    upper.startsWith('SESSION_') ||
    upper.startsWith('ROLE_') ||
    upper.startsWith('USER_') ||
    upper.startsWith('SETTINGS_') ||
    upper.startsWith('APP_SETTINGS_')
  ) {
    return 'accounts';
  }
  return 'classes';
}

const KNOWN_ACTION_LABELS: Readonly<Record<string, string>> = {
  STAFF_CREATED: 'Staff account created',
  STAFF_UPDATED: 'Staff account updated',
  STAFF_DISABLED: 'Staff account disabled',
  STAFF_ROLES_UPDATED: 'Staff roles changed',
  STAFF_ROLE_ASSIGNED: 'Staff role assigned',
  STAFF_ROLE_REVOKED: 'Staff role removed',
  SETTINGS_UPDATED: 'Application settings updated',
  APP_SETTINGS_UPDATED: 'Application settings updated',
  AUTH_LOGIN_SUCCEEDED: 'Staff signed in',
  AUTH_LOGIN_FAILED: 'Staff sign-in failed',
  AUTH_LOGOUT: 'Staff signed out',
  AUTH_SESSION_REVOKED: 'Staff session revoked',
  POLICY_PROFILE_CREATED: 'Restriction profile created',
  POLICY_PROFILE_UPDATED: 'Restriction profile updated',
  POLICY_PROFILE_ARCHIVED: 'Restriction profile archived',
  POLICY_VERSION_APPROVED: 'Restriction profile version approved',
  POLICY_APPLIED: 'Website restrictions applied',
  POLICY_RESTORED: 'Network rules restored',
  POLICY_RECONCILED: 'Network rules reconciled',
  CLASSROOM_CREATED: 'Class created',
  CLASSROOM_UPDATED: 'Class updated',
  CLASSROOM_STARTED: 'Class started',
  CLASSROOM_ENDED: 'Class ended',
  CLASSROOM_CANCELLED: 'Class cancelled',
  ATTENDANCE_CORRECTED: 'Attendance corrected',
  ATTENDANCE_CORRECTION_UNDONE: 'Attendance correction undone',
  ATTENDANCE_FINALISED: 'Attendance finalised',
};

export function formatAuditAction(action: string): string {
  const upper = action.trim().toUpperCase();
  const known = KNOWN_ACTION_LABELS[upper];
  if (known) return known;
  const cleaned = action
    .replace(/[._-]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return action;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function getAuditOutcomeTone(outcome: string): StatusTone {
  const upper = outcome.trim().toUpperCase();
  if (
    upper.includes('SUCCESS') ||
    upper.includes('SUCCEEDED') ||
    upper.includes('VERIFIED') ||
    upper === 'OK' ||
    upper === 'ALLOWED'
  ) {
    return 'success';
  }
  if (
    upper.includes('FAIL') ||
    upper.includes('DENIED') ||
    upper.includes('ERROR') ||
    upper.includes('REJECT') ||
    upper.includes('UNRESOLVED')
  ) {
    return 'danger';
  }
  if (
    upper.includes('DEGRADED') ||
    upper.includes('WARN') ||
    upper.includes('PARTIAL') ||
    upper.includes('PENDING')
  ) {
    return 'warning';
  }
  if (upper.includes('PROGRESS') || upper.includes('START')) {
    return 'info';
  }
  return 'neutral';
}

export function formatAuditOutcome(outcome: string): string {
  const cleaned = outcome
    .replace(/[._-]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return outcome;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Formats a short quotable reference for IT without exposing raw database IDs
 * in body copy (SKILL.md §3).
 */
export function formatOperationReference(operationId: string): string {
  const compact = operationId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `OP-${compact.slice(0, 6) || 'REF'}`;
}

export function getRoleTone(role: string): StatusTone {
  if (role === 'SYS') return 'warning';
  if (role === 'NET') return 'info';
  return 'neutral';
}

export function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildAuditCsv(entries: readonly AuditLogEntry[]): string {
  const headers = [
    'Time',
    'Actor',
    'Actor kind',
    'Action',
    'Where',
    'Outcome',
    'Reference',
    'Correction',
  ];
  const rows = entries.map((entry) => {
    const time = formatAuditTimestamp(entry.occurredAt).full;
    const actor = entry.actor.name ?? entry.actor.kind;
    const whereParts: string[] = [];
    if (entry.classroom) whereParts.push(entry.classroom.title);
    if (entry.scope) whereParts.push(entry.scope.name);
    const where = whereParts.join(' · ') || 'System';
    const ref = entry.operationId
      ? formatOperationReference(entry.operationId)
      : '';
    const correction = entry.correctionDetails
      ? `${entry.correctionDetails.oldStatus} -> ${entry.correctionDetails.newStatus} (${entry.correctionDetails.reason})`
      : '';

    return [
      time,
      actor,
      entry.actor.kind,
      formatAuditAction(entry.action),
      where,
      formatAuditOutcome(entry.outcome),
      ref,
      correction,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function downloadAuditCsv(
  entries: readonly AuditLogEntry[],
  filename = 'classroomcast-audit-log.csv',
): void {
  const csv = buildAuditCsv(entries);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
