import type {
  PolicyProfileOption,
  PolicyProfileRecord,
} from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import { isFullPolicyProfileRecord } from '../policy-status-helpers';

export interface ProfileSelectorPreviewProps {
  profile: PolicyProfileOption | PolicyProfileRecord | null;
}

/**
 * Displays a concise rule preview beneath the teacher's restriction profile
 * selector (T16.70) while staying compatible with both full `PolicyProfileRecord`
 * responses and minimal `PolicyProfileOption` objects.
 */
export function ProfileSelectorPreview({
  profile,
}: ProfileSelectorPreviewProps) {
  if (!profile) return null;

  const full = isFullPolicyProfileRecord(profile) ? profile : null;
  const content = full?.latestVersion.content ?? null;

  return (
    <div className="mt-2.5 flex flex-col gap-2 rounded-lg border border-line bg-paper p-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="font-semibold text-ink">
          {profile.name}{' '}
          <span className="font-mono text-xs font-medium text-ink-3">
            v{profile.versionNumber}
          </span>
        </strong>
        {content && (
          <span className="rounded-pill bg-sand px-2 py-0.5 text-xs font-semibold text-ink-2">
            {content.defaultMode === 'BLOCK_ALL'
              ? en.restrictions.selector.modeBlockBadge
              : en.restrictions.selector.modeAllowBadge}
          </span>
        )}
      </div>

      {profile.summary && <p className="text-ink-2">{profile.summary}</p>}

      {content && (
        <div className="flex flex-wrap gap-2 text-xs">
          {content.blockedDomains.length > 0 && (
            <span className="font-mono text-danger">
              {content.blockedDomains.length}{' '}
              {en.restrictions.selector.blockedCountSuffix}:{' '}
              {content.blockedDomains.slice(0, 3).join(', ')}
              {content.blockedDomains.length > 3 ? '…' : ''}
            </span>
          )}
          {content.allowedDomains.length > 0 && (
            <span className="font-mono text-success">
              {content.allowedDomains.length}{' '}
              {en.restrictions.selector.allowedCountSuffix}:{' '}
              {content.allowedDomains.slice(0, 3).join(', ')}
              {content.allowedDomains.length > 3 ? '…' : ''}
            </span>
          )}
        </div>
      )}

      <p className="text-xs text-ink-3">
        {en.restrictions.selector.saveBeforeApplyNote}
      </p>
    </div>
  );
}
