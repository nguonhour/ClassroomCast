import type { AuditLogEntry } from '@classroomcast/shared';
import { Download, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  StatusChip,
} from '@/shared/ui';
import { AdminApiError, listAuditLogsApi } from '../admin-api';
import {
  type AuditArea,
  classifyAuditArea,
  downloadAuditCsv,
  formatAuditAction,
  formatAuditOutcome,
  formatAuditTimestamp,
  formatOperationReference,
  getAuditOutcomeTone,
} from '../admin-helpers';

const PAGE_SIZE = 50;

export function AdminAuditPage() {
  const copy = en.admin.audit;
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [area, setArea] = useState<AuditArea>('all');

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const response = await listAuditLogsApi({ limit: PAGE_SIZE });
      setEntries(response.entries);
      setNextCursor(response.nextCursor);
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 403) {
        setError(en.admin.common.forbiddenBody);
      } else if (caught instanceof AdminApiError && caught.status === 401) {
        setError(en.admin.common.sessionExpiredBody);
      } else {
        setError(en.admin.common.loadErrorBody);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listAuditLogsApi({ limit: PAGE_SIZE })
      .then((response) => {
        if (cancelled) return;
        setEntries(response.entries);
        setNextCursor(response.nextCursor);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        if (caught instanceof AdminApiError && caught.status === 403) {
          setError(en.admin.common.forbiddenBody);
        } else if (caught instanceof AdminApiError && caught.status === 401) {
          setError(en.admin.common.sessionExpiredBody);
        } else {
          setError(en.admin.common.loadErrorBody);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const response = await listAuditLogsApi({
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      setEntries((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const added = response.entries.filter((item) => !seen.has(item.id));
        return [...prev, ...added];
      });
      setNextCursor(response.nextCursor);
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 401) {
        setError(en.admin.common.sessionExpiredBody);
      } else {
        setError(en.admin.common.loadErrorBody);
      }
    } finally {
      setLoadingMore(false);
    }
  }

  const areaCounts = useMemo(() => {
    const counts: Record<AuditArea, number> = {
      all: entries.length,
      accounts: 0,
      classes: 0,
      profiles: 0,
      network: 0,
    };
    for (const entry of entries) {
      counts[classifyAuditArea(entry.action)] += 1;
    }
    return counts;
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const query = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (area !== 'all' && classifyAuditArea(entry.action) !== area) {
        return false;
      }
      if (!query) return true;
      const actor = (entry.actor.name ?? entry.actor.kind).toLowerCase();
      const actionLabel = formatAuditAction(entry.action).toLowerCase();
      const rawAction = entry.action.toLowerCase();
      const classroom = entry.classroom?.title.toLowerCase() ?? '';
      const scope = entry.scope?.name.toLowerCase() ?? '';
      const outcome = entry.outcome.toLowerCase();
      const ref = entry.operationId
        ? formatOperationReference(entry.operationId).toLowerCase()
        : '';
      return (
        actor.includes(query) ||
        actionLabel.includes(query) ||
        rawAction.includes(query) ||
        classroom.includes(query) ||
        scope.includes(query) ||
        outcome.includes(query) ||
        ref.includes(query)
      );
    });
  }, [area, entries, search]);

  const areaTabs: { id: AuditArea; label: string; count: number }[] = [
    { id: 'all', label: copy.areaAll, count: areaCounts.all },
    { id: 'accounts', label: copy.areaAccounts, count: areaCounts.accounts },
    { id: 'classes', label: copy.areaClasses, count: areaCounts.classes },
    { id: 'profiles', label: copy.areaProfiles, count: areaCounts.profiles },
    { id: 'network', label: copy.areaNetwork, count: areaCounts.network },
  ];

  const hasFilters = area !== 'all' || search.trim().length > 0;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.admin.eyebrow}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {copy.title}
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-5 text-ink-2">
            {copy.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            loading={refreshing}
            onClick={() => void handleRefresh()}
            type="button"
            variant="secondary"
          >
            {!refreshing && (
              <RefreshCw
                aria-hidden="true"
                className="size-[18px]"
                strokeWidth={2}
              />
            )}
            {refreshing
              ? en.admin.common.refreshingButton
              : en.admin.common.refreshButton}
          </Button>
          <Button
            disabled={filteredEntries.length === 0}
            onClick={() => downloadAuditCsv(filteredEntries)}
            type="button"
            variant="secondary"
          >
            <Download
              aria-hidden="true"
              className="size-[18px]"
              strokeWidth={2}
            />
            {copy.exportButton}
          </Button>
        </div>
      </header>

      {error && (
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex flex-col gap-1">
              <p className="text-[15px] font-semibold text-ink">
                {en.admin.common.loadErrorTitle}
              </p>
              <p className="text-sm text-ink-2">{error}</p>
            </div>
            <Button
              onClick={() => void handleRefresh()}
              size="sm"
              type="button"
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex w-full max-w-sm flex-col gap-1.5">
              <Label htmlFor="audit-search">{copy.searchLabel}</Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3"
                  strokeWidth={2}
                />
                <Input
                  className="pl-10"
                  id="audit-search"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={copy.searchPlaceholder}
                  type="search"
                  value={search}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {areaTabs.map((tab) => {
                const active = area === tab.id;
                return (
                  <button
                    aria-pressed={active}
                    className={`min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron ${
                      active
                        ? 'border-indigo bg-indigo-soft text-indigo'
                        : 'border-line bg-surface text-ink-2 hover:bg-sand'
                    }`}
                    key={tab.id}
                    onClick={() => setArea(tab.id)}
                    type="button"
                  >
                    {tab.label}{' '}
                    <span className="font-mono text-xs opacity-80">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="text-xs text-ink-3">
            {filteredEntries.length} / {entries.length} {copy.shownCountSuffix}{' '}
            ({entries.length} {copy.loadedCountSuffix})
          </p>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-4">
          {loading ? (
            <p className="py-4 text-sm text-ink-3">{en.common.loading}</p>
          ) : filteredEntries.length === 0 ? (
            <div className="flex flex-col items-start gap-3 py-4">
              <p className="text-sm text-ink-2">
                {entries.length === 0 ? copy.emptyAll : copy.emptyFiltered}
              </p>
              {hasFilters && (
                <Button
                  onClick={() => {
                    setArea('all');
                    setSearch('');
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {copy.clearFiltersButton}
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs font-semibold tracking-[0.04em] text-ink-3 uppercase">
                    <th className="py-2.5 pr-4">{copy.colTime}</th>
                    <th className="px-4 py-2.5">{copy.colWho}</th>
                    <th className="px-4 py-2.5">{copy.colWhat}</th>
                    <th className="px-4 py-2.5">{copy.colWhere}</th>
                    <th className="py-2.5 pl-4 text-right">{copy.colResult}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand">
                  {filteredEntries.map((entry) => {
                    const ts = formatAuditTimestamp(entry.occurredAt);
                    const actorName =
                      entry.actor.name ??
                      (entry.actor.kind === 'SYSTEM'
                        ? copy.actorSystem
                        : copy.actorService);
                    const whereParts: string[] = [];
                    if (entry.classroom) whereParts.push(entry.classroom.title);
                    if (entry.scope) whereParts.push(entry.scope.name);
                    const whereText =
                      whereParts.join(' · ') || copy.whereSystem;

                    return (
                      <tr className="align-top" key={entry.id}>
                        <td className="py-3.5 pr-4 font-mono text-xs whitespace-nowrap text-ink-2">
                          <div>{ts.date}</div>
                          <div className="text-ink-3">{ts.time}</div>
                        </td>
                        <td className="px-4 py-3.5 text-ink">
                          <span className="font-medium">{actorName}</span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-ink">
                            {formatAuditAction(entry.action)}
                          </div>
                          {entry.correctionDetails && (
                            <p className="mt-1 text-xs text-ink-2">
                              {copy.correctionPrefix}{' '}
                              {entry.correctionDetails.oldStatus} →{' '}
                              {entry.correctionDetails.newStatus} —{' '}
                              {entry.correctionDetails.reason}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-ink-2">{whereText}</td>
                        <td className="py-3.5 pl-4 text-right">
                          <div className="flex flex-col items-end gap-1">
                            <StatusChip
                              label={formatAuditOutcome(entry.outcome)}
                              tone={getAuditOutcomeTone(entry.outcome)}
                            />
                            {entry.operationId && (
                              <span className="font-mono text-xs text-ink-3">
                                {formatOperationReference(entry.operationId)}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!loading && entries.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand pt-4">
              {nextCursor ? (
                <Button
                  loading={loadingMore}
                  onClick={() => void handleLoadMore()}
                  type="button"
                  variant="secondary"
                >
                  {loadingMore ? copy.loadingMoreButton : copy.loadMoreButton}
                </Button>
              ) : (
                <p className="text-xs text-ink-3">{copy.endOfLogNote}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* TODO(D13): Retention period is unresolved and managed on the server. */}
      <Card variant="quiet">
        <CardHeader>
          <CardTitle>{copy.immutabilityTitle}</CardTitle>
          <CardDescription>{copy.immutabilityBody}</CardDescription>
        </CardHeader>
        <CardContent className="pt-2" />
      </Card>
    </div>
  );
}
