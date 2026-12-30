import type {
  PolicyDefaultMode,
  PolicyProfileOption,
  PolicyProfileRecord,
  PolicyUiStatus,
} from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import type { StatusTone } from '@/shared/ui';

export interface PolicyStatusDisplay {
  label: string;
  tone: StatusTone;
}

/**
 * Exact SKILL.md §4 Network status labels and tones mapped from `PolicyUiStatus`.
 * Desired, applying, verified, failed/degraded, restoring, restored, and
 * unresolved states stay visibly distinct (BR09, BR11, BR12, BR14, T16.86).
 */
export function getPolicyUiStatusDisplay(
  uiStatus: PolicyUiStatus,
): PolicyStatusDisplay {
  switch (uiStatus) {
    case 'NOT_APPLIED':
    case 'DESIRED':
      return { label: en.status.network.noRestrictions, tone: 'neutral' };
    case 'APPLYING':
      return { label: en.status.network.applying, tone: 'info' };
    case 'VERIFIED':
      return { label: en.status.network.verified, tone: 'success' };
    case 'DEGRADED':
    case 'FAILED':
      return { label: en.status.network.checkFailed, tone: 'warning' };
    case 'RESTORING':
      return { label: en.status.network.restoring, tone: 'info' };
    case 'RESTORED':
      return { label: en.status.network.restored, tone: 'success' };
    case 'UNRESOLVED':
      return { label: en.status.network.restoreFailed, tone: 'danger' };
  }
}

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

/** Formats ISO timestamps as `30 Nov 2026` per SKILL.md §3. */
export function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.getDate();
  const month = MONTHS_SHORT[date.getMonth()];
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

/** Formats ISO timestamps as 24-hour `08:02` per SKILL.md §3. */
export function formatTime24(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function isFullPolicyProfileRecord(
  profile: PolicyProfileOption | PolicyProfileRecord,
): profile is PolicyProfileRecord {
  return (
    'latestVersion' in profile &&
    profile.latestVersion !== null &&
    typeof profile.latestVersion === 'object'
  );
}

/** Summarizes a profile's rule counts in plain language for tables and cards. */
export function formatRuleSummary(params: {
  defaultMode: PolicyDefaultMode;
  blockedCount: number;
  allowedCount: number;
}): string {
  const blockedWord = params.blockedCount === 1 ? 'site' : 'sites';
  const allowedWord = params.allowedCount === 1 ? 'site' : 'sites';
  const exceptionWord = params.allowedCount === 1 ? 'exception' : 'exceptions';

  if (params.defaultMode === 'BLOCK_ALL') {
    return `Only ${params.allowedCount} ${allowedWord} allowed`;
  }
  return `${params.blockedCount} ${blockedWord} blocked · ${params.allowedCount} ${exceptionWord}`;
}
