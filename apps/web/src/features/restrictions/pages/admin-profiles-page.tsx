import type { PolicyProfileRecord } from '@classroomcast/shared';
import { Archive, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import { ArchiveProfileDialog } from '../components/archive-profile-dialog';
import { formatDateShort, formatRuleSummary } from '../policy-status-helpers';
import {
  archivePolicyProfileApi,
  listPolicyProfilesApi,
} from '../restrictions-api';

export interface AdminProfilesPageProps {
  portal: 'sys' | 'net';
}

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

/**
 * UI11 · Restriction profiles list (AdminProfiles.dc.html) — T16.65, T16.63.
 * SYS manages (create, edit, archive) profiles; NET inspects assigned profiles
 * and approves saved versions per network scope.
 */
export function AdminProfilesPage({ portal }: AdminProfilesPageProps) {
  const basePath = portal === 'net' ? '/net/profiles' : '/sys/profiles';
  const eyebrow = portal === 'net' ? en.roles.NET.code : en.roles.SYS.code;
  const canManageProfiles = portal === 'sys';

  const [profiles, setProfiles] = useState<PolicyProfileRecord[]>([]);
  const [loadState, setLoadState] = useState<
    'loading' | 'ready' | 'forbidden' | 'error'
  >('loading');
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [archiveTarget, setArchiveTarget] =
    useState<PolicyProfileRecord | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadProfiles = useCallback(async () => {
    setLoadState('loading');
    const result = await listPolicyProfilesApi();
    if (result.status === 'ok') {
      setProfiles(result.profiles);
      setLoadState('ready');
    } else if (result.status === 'forbidden') {
      setProfiles([]);
      setLoadState('forbidden');
    } else {
      setProfiles([]);
      setLoadState('error');
    }
  }, []);

  useEffect(() => {
    let active = true;
    void listPolicyProfilesApi().then((result) => {
      if (!active) return;
      if (result.status === 'ok') {
        setProfiles(result.profiles);
        setLoadState('ready');
      } else if (result.status === 'forbidden') {
        setProfiles([]);
        setLoadState('forbidden');
      } else {
        setProfiles([]);
        setLoadState('error');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const filteredProfiles = profiles.filter((profile) => {
    if (filter === 'ACTIVE') return !profile.archived;
    if (filter === 'INACTIVE') return profile.archived;
    return true;
  });

  async function handleConfirmArchive() {
    if (!archiveTarget) return;
    setActionError(null);
    setStatusNotice(null);
    setArchiving(true);
    const result = await archivePolicyProfileApi(archiveTarget.id);
    setArchiving(false);

    if (result.status === 'ok') {
      setProfiles((prev) =>
        prev.map((p) => (p.id === result.profile.id ? result.profile : p)),
      );
      setStatusNotice(
        `${result.profile.name} ${en.restrictions.list.archivedToastSuffix}`,
      );
      setArchiveTarget(null);
      return;
    }

    setArchiveTarget(null);
    setActionError(result.message ?? en.restrictions.list.archiveErrorFallback);
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {eyebrow}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {en.restrictions.list.title}
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-ink-2">
            {canManageProfiles
              ? en.restrictions.list.subtitle
              : en.restrictions.list.netSubtitle}
          </p>
        </div>

        {canManageProfiles && (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button asChild variant="hero">
              <Link to={`${basePath}/new`}>
                <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
                {en.restrictions.list.newProfileButton}
              </Link>
            </Button>
          </div>
        )}
      </header>

      {statusNotice && (
        <Card
          aria-live="polite"
          className="px-4 py-3 text-sm"
          role="status"
          variant="success"
        >
          {statusNotice}
        </Card>
      )}

      {actionError && (
        <Card className="px-4 py-3 text-sm" role="alert" variant="alert">
          <strong className="font-semibold text-ink">{actionError}</strong>
        </Card>
      )}

      {loadState === 'loading' && (
        <Card aria-busy="true">
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-ink-2">{en.restrictions.list.loading}</p>
            <div className="h-4 w-48 rounded bg-sand" />
            <div className="h-4 w-full rounded bg-sand" />
            <div className="h-4 w-3/4 rounded bg-sand" />
          </CardContent>
        </Card>
      )}

      {loadState === 'forbidden' && (
        <Card role="alert" variant="alert">
          <CardContent>
            <p className="text-sm font-semibold text-ink">
              {en.restrictions.list.forbiddenError}
            </p>
          </CardContent>
        </Card>
      )}

      {loadState === 'error' && (
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-col items-start gap-3">
            <h2 className="text-[17px] font-semibold text-ink">
              {en.restrictions.list.loadErrorTitle}
            </h2>
            <p className="text-sm text-ink-2">
              {en.restrictions.list.loadErrorBody}
            </p>
            <Button onClick={() => void loadProfiles()} variant="secondary">
              <RefreshCw
                aria-hidden="true"
                className="size-4"
                strokeWidth={2}
              />
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      )}

      {loadState === 'ready' && (
        <>
          {/* Status filter pills */}
          <div
            aria-label={en.restrictions.list.filterAriaLabel}
            className="flex flex-wrap items-center gap-2"
            role="group"
          >
            {(
              [
                ['ALL', en.restrictions.list.filterAll, profiles.length],
                [
                  'ACTIVE',
                  en.restrictions.list.filterActive,
                  profiles.filter((p) => !p.archived).length,
                ],
                [
                  'INACTIVE',
                  en.restrictions.list.filterArchived,
                  profiles.filter((p) => p.archived).length,
                ],
              ] as const
            ).map(([key, label, count]) => (
              <button
                aria-pressed={filter === key}
                className={cn(
                  'inline-flex min-h-[36px] items-center gap-2 rounded-md border px-3 text-[13px] font-semibold transition-colors',
                  filter === key
                    ? 'border-indigo bg-indigo-soft text-indigo'
                    : 'border-line bg-surface text-ink-2 hover:bg-sand hover:text-ink',
                )}
                key={key}
                onClick={() => setFilter(key)}
                type="button"
              >
                <span>{label}</span>
                <span className="rounded-pill bg-paper px-1.5 py-0.5 font-mono text-[11px] text-ink-2">
                  {count}
                </span>
              </button>
            ))}
          </div>

          {profiles.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-start gap-3">
                <h2 className="text-[17px] font-semibold text-ink">
                  {en.restrictions.list.emptyTitle}
                </h2>
                <p className="max-w-xl text-sm leading-relaxed text-ink-2">
                  {canManageProfiles
                    ? en.restrictions.list.emptyBody
                    : en.restrictions.list.netEmptyBody}
                </p>
                {canManageProfiles && (
                  <Button asChild variant="primary">
                    <Link to={`${basePath}/new`}>
                      <Plus
                        aria-hidden="true"
                        className="size-4"
                        strokeWidth={2}
                      />
                      {en.restrictions.list.newProfileButton}
                    </Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : filteredProfiles.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-start gap-3">
                <p className="text-sm text-ink-2">
                  {en.restrictions.list.emptyFilteredBody}
                </p>
                <Button
                  onClick={() => setFilter('ALL')}
                  size="sm"
                  variant="secondary"
                >
                  {en.restrictions.list.showAllButton}
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card aria-label={en.restrictions.list.title}>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-line bg-paper text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                      <th className="px-4 py-3" scope="col">
                        {en.restrictions.list.colProfile}
                      </th>
                      <th className="px-4 py-3" scope="col">
                        {en.restrictions.list.colDefaultMode}
                      </th>
                      <th className="px-4 py-3" scope="col">
                        {en.restrictions.list.colRules}
                      </th>
                      <th className="px-4 py-3" scope="col">
                        {en.restrictions.list.colStatus}
                      </th>
                      <th className="px-4 py-3" scope="col">
                        {en.restrictions.list.colAction}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProfiles.map((profile) => {
                      const content = profile.latestVersion.content;
                      return (
                        <tr
                          className="border-b border-sand align-top last:border-b-0"
                          key={profile.id}
                        >
                          <td className="px-4 py-3">
                            <div className="font-semibold text-ink">
                              {profile.name}{' '}
                              <span className="font-mono text-xs font-medium text-ink-3">
                                v{profile.versionNumber}
                              </span>
                            </div>
                            {profile.description && (
                              <p className="mt-0.5 text-xs text-ink-2">
                                {profile.description}
                              </p>
                            )}
                            <p className="mt-1 text-xs text-ink-3">
                              {en.restrictions.list.updatedPrefix}{' '}
                              {formatDateShort(profile.updatedAt)}
                            </p>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-ink">
                            {content.defaultMode === 'BLOCK_ALL'
                              ? en.restrictions.list.modeBlockShort
                              : en.restrictions.list.modeAllowShort}
                          </td>
                          <td className="px-4 py-3 text-[13px] text-ink-2">
                            {formatRuleSummary({
                              defaultMode: content.defaultMode,
                              blockedCount: content.blockedDomains.length,
                              allowedCount: content.allowedDomains.length,
                            })}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusChip
                              label={
                                profile.archived
                                  ? en.restrictions.list.statusArchived
                                  : en.restrictions.list.statusActive
                              }
                              tone={profile.archived ? 'neutral' : 'success'}
                            />
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-2">
                              <Button asChild size="sm" variant="secondary">
                                <Link to={`${basePath}/${profile.id}`}>
                                  <Pencil
                                    aria-hidden="true"
                                    className="size-3.5"
                                    strokeWidth={2}
                                  />
                                  {profile.archived
                                    ? en.restrictions.list.viewButton
                                    : canManageProfiles
                                      ? en.restrictions.list.editButton
                                      : en.restrictions.list
                                          .inspectApproveButton}
                                </Link>
                              </Button>
                              {canManageProfiles && !profile.archived && (
                                <Button
                                  onClick={() => setArchiveTarget(profile)}
                                  size="sm"
                                  variant="ghost"
                                >
                                  <Archive
                                    aria-hidden="true"
                                    className="size-3.5"
                                    strokeWidth={2}
                                  />
                                  {en.restrictions.list.archiveButton}
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      <Card className="px-4 py-3 text-[13px] leading-relaxed" variant="info">
        {en.restrictions.list.teacherScopeNote}
      </Card>

      <Card className="px-4 py-3.5 text-[13px] leading-relaxed" variant="quiet">
        <strong className="font-semibold text-ink">
          {en.restrictions.list.knownLimitsTitle}
        </strong>{' '}
        {en.restrictions.list.knownLimitsBody}
      </Card>

      <ArchiveProfileDialog
        onConfirm={handleConfirmArchive}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
        open={Boolean(archiveTarget)}
        profileName={archiveTarget?.name ?? null}
        submitting={archiving}
      />
    </div>
  );
}
