import type { StaffAccountRecord } from '@classroomcast/shared';
import { RefreshCw, Search, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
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
import { AdminApiError, listStaffApi } from '../admin-api';
import { getRoleTone } from '../admin-helpers';

type StaffFilter = 'ALL' | 'TCH' | 'SYS' | 'NET' | 'DISABLED';

export function AdminUsersPage() {
  const copy = en.admin.users;
  const { user: currentUser } = useAuth();
  const [accounts, setAccounts] = useState<StaffAccountRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StaffFilter>('ALL');

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const list = await listStaffApi();
      setAccounts(list);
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
    void listStaffApi()
      .then((list) => {
        if (cancelled) return;
        setAccounts(list);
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

  const counts = useMemo(
    () => ({
      ALL: accounts.length,
      TCH: accounts.filter((a) => a.roles.includes('TCH')).length,
      SYS: accounts.filter((a) => a.roles.includes('SYS')).length,
      NET: accounts.filter((a) => a.roles.includes('NET')).length,
      DISABLED: accounts.filter((a) => a.accountStatus === 'DISABLED').length,
    }),
    [accounts],
  );

  const filteredAccounts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return accounts.filter((account) => {
      if (filter === 'DISABLED' && account.accountStatus !== 'DISABLED') {
        return false;
      }
      if (
        (filter === 'TCH' || filter === 'SYS' || filter === 'NET') &&
        !account.roles.includes(filter)
      ) {
        return false;
      }
      if (!query) return true;
      return (
        account.fullName.toLowerCase().includes(query) ||
        (account.username?.toLowerCase().includes(query) ?? false) ||
        (account.email?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [accounts, filter, search]);

  const filterTabs: { id: StaffFilter; label: string; count: number }[] = [
    { id: 'ALL', label: copy.filterAll, count: counts.ALL },
    { id: 'TCH', label: copy.filterTch, count: counts.TCH },
    { id: 'SYS', label: copy.filterSys, count: counts.SYS },
    { id: 'NET', label: copy.filterNet, count: counts.NET },
    { id: 'DISABLED', label: copy.filterDisabled, count: counts.DISABLED },
  ];

  const hasFilters = filter !== 'ALL' || search.trim().length > 0;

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
          <Button asChild variant="hero">
            <Link to="/sys/users/new">
              <UserPlus
                aria-hidden="true"
                className="size-[18px]"
                strokeWidth={2}
              />
              {copy.addStaffButton}
            </Link>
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
              <Label htmlFor="staff-search">{copy.searchLabel}</Label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3"
                  strokeWidth={2}
                />
                <Input
                  className="pl-10"
                  id="staff-search"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={copy.searchPlaceholder}
                  type="search"
                  value={search}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {filterTabs.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    aria-pressed={active}
                    className={`min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron ${
                      active
                        ? 'border-indigo bg-indigo-soft text-indigo'
                        : 'border-line bg-surface text-ink-2 hover:bg-sand'
                    }`}
                    key={tab.id}
                    onClick={() => setFilter(tab.id)}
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
            {filteredAccounts.length} / {accounts.length} {copy.shownSuffix}
          </p>
        </CardHeader>

        <CardContent className="pt-4">
          {loading ? (
            <p className="py-4 text-sm text-ink-3">{en.common.loading}</p>
          ) : filteredAccounts.length === 0 ? (
            <div className="flex flex-col items-start gap-3 py-4">
              <p className="text-sm text-ink-2">
                {accounts.length === 0 ? copy.emptyAll : copy.emptyFiltered}
              </p>
              {hasFilters && (
                <Button
                  onClick={() => {
                    setFilter('ALL');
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
              <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs font-semibold tracking-[0.04em] text-ink-3 uppercase">
                    <th className="py-2.5 pr-4">{copy.colStaff}</th>
                    <th className="px-4 py-2.5">{copy.colRoles}</th>
                    <th className="px-4 py-2.5">{copy.colStatus}</th>
                    <th className="py-2.5 pl-4 text-right">
                      {copy.colActions}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand">
                  {filteredAccounts.map((account) => {
                    const isSelf = currentUser?.id === account.id;
                    const isActive = account.accountStatus === 'ACTIVE';
                    return (
                      <tr className="align-middle" key={account.id}>
                        <td className="py-3.5 pr-4">
                          <div className="flex flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-ink">
                                {account.fullName}
                              </span>
                              {isSelf && (
                                <StatusChip label={copy.youBadge} tone="info" />
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
                              <span className="font-mono text-ink-2">
                                {account.username ??
                                  en.admin.common.noUsernameRecorded}
                              </span>
                              {account.email && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">
                                    {account.email}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          {account.roles.length === 0 ? (
                            <span className="text-xs text-ink-3">
                              {en.admin.common.noRolesAssigned}
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {account.roles.map((role) => (
                                <StatusChip
                                  key={role}
                                  label={role}
                                  tone={getRoleTone(role)}
                                />
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusChip
                            label={
                              isActive
                                ? en.admin.common.statusActive
                                : en.admin.common.statusDisabled
                            }
                            tone={isActive ? 'success' : 'neutral'}
                          />
                        </td>
                        <td className="py-3.5 pl-4 text-right">
                          <Button asChild size="sm" variant="secondary">
                            <Link to={`/sys/users/${account.id}`}>
                              {copy.editButton}
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card variant="quiet">
        <CardHeader>
          <CardTitle>{copy.roleLegendTitle}</CardTitle>
          <CardDescription>{copy.roleLegendNote}</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 pt-4 md:grid-cols-3">
          {(['TCH', 'SYS', 'NET'] as const).map((code) => (
            <div
              className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-3.5"
              key={code}
            >
              <div className="flex items-center gap-2">
                <StatusChip label={code} tone={getRoleTone(code)} />
                <span className="text-sm font-semibold text-ink">
                  {en.roles[code].name}
                </span>
              </div>
              <p className="text-[13px] leading-[19px] text-ink-2">
                {en.roles[code].portalDescription}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
