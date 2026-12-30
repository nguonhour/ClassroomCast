import type {
  AppSettingsResponse,
  AuditLogEntry,
  DependencyStatus,
  HealthResponse,
  StaffAccountRecord,
} from '@classroomcast/shared';
import {
  Activity,
  ArrowRight,
  FileText,
  RefreshCw,
  Settings,
  UserPlus,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  StatusChip,
  type StatusTone,
} from '@/shared/ui';
import {
  AdminApiError,
  getAppSettingsApi,
  getSystemHealthApi,
  listAuditLogsApi,
  listStaffApi,
} from '../admin-api';
import {
  formatAdminDateTime,
  formatAuditAction,
  formatAuditOutcome,
  formatAuditTimestamp,
  getAuditOutcomeTone,
} from '../admin-helpers';

interface DashboardState {
  staff: StaffAccountRecord[];
  recentAudit: AuditLogEntry[];
  settings: AppSettingsResponse | null;
  health: HealthResponse | null;
  healthReachable: boolean;
}

function dependencyChip(
  status: DependencyStatus | null,
  reachable: boolean,
): { label: string; tone: StatusTone } {
  if (!reachable || status === null) {
    return { label: en.status.service.down, tone: 'danger' };
  }
  return status === 'up'
    ? { label: en.status.service.running, tone: 'success' }
    : { label: en.status.service.down, tone: 'danger' };
}

export function SysHomePage() {
  const copy = en.admin.dashboard;
  const [data, setData] = useState<DashboardState>({
    staff: [],
    recentAudit: [],
    settings: null,
    health: null,
    healthReachable: false,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDashboardData = useCallback(async (): Promise<{
    nextData: DashboardState;
    nextError: string | null;
  }> => {
    const [staffResult, auditResult, settingsResult, healthResult] =
      await Promise.allSettled([
        listStaffApi(),
        listAuditLogsApi({ limit: 6 }),
        getAppSettingsApi(),
        getSystemHealthApi(),
      ]);

    const primaryErrors = [staffResult, auditResult, settingsResult].filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    let nextError: string | null = null;
    if (primaryErrors.length === 3) {
      const first = primaryErrors[0].reason;
      if (first instanceof AdminApiError && first.status === 403) {
        nextError = en.admin.common.forbiddenBody;
      } else if (first instanceof AdminApiError && first.status === 401) {
        nextError = en.admin.common.sessionExpiredBody;
      } else {
        nextError = en.admin.common.loadErrorBody;
      }
    } else if (primaryErrors.length > 0) {
      nextError = en.admin.common.loadErrorBody;
    }

    return {
      nextData: {
        staff: staffResult.status === 'fulfilled' ? staffResult.value : [],
        recentAudit:
          auditResult.status === 'fulfilled' ? auditResult.value.entries : [],
        settings:
          settingsResult.status === 'fulfilled' ? settingsResult.value : null,
        health: healthResult.status === 'fulfilled' ? healthResult.value : null,
        healthReachable: healthResult.status === 'fulfilled',
      },
      nextError,
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const { nextData, nextError } = await fetchDashboardData();
      setData(nextData);
      setError(nextError);
    } finally {
      setRefreshing(false);
    }
  }, [fetchDashboardData]);

  useEffect(() => {
    let cancelled = false;
    void fetchDashboardData().then(({ nextData, nextError }) => {
      if (cancelled) return;
      setData(nextData);
      setError(nextError);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchDashboardData]);

  const activeStaff = data.staff.filter(
    (account) => account.accountStatus === 'ACTIVE',
  );
  const disabledCount = data.staff.length - activeStaff.length;
  const teacherCount = activeStaff.filter((account) =>
    account.roles.includes('TCH'),
  ).length;
  const sysCount = activeStaff.filter((account) =>
    account.roles.includes('SYS'),
  ).length;
  const netCount = activeStaff.filter((account) =>
    account.roles.includes('NET'),
  ).length;

  const stats = [
    { label: copy.statActiveStaff, value: activeStaff.length },
    { label: copy.statTeachers, value: teacherCount },
    { label: copy.statSysAdmins, value: sysCount },
    { label: copy.statNetAdmins, value: netCount },
    { label: copy.statDisabled, value: disabledCount },
  ];

  const serviceRows = [
    {
      label: copy.serviceApiLabel,
      chip: data.healthReachable
        ? { label: en.status.service.running, tone: 'success' as StatusTone }
        : { label: en.status.service.down, tone: 'danger' as StatusTone },
    },
    {
      label: copy.serviceDatabaseLabel,
      chip: dependencyChip(
        data.health?.checks.database ?? null,
        data.healthReachable,
      ),
    },
    {
      label: copy.serviceRedisLabel,
      chip: dependencyChip(
        data.health?.checks.redis ?? null,
        data.healthReachable,
      ),
    },
    {
      label: copy.serviceLivekitLabel,
      chip: dependencyChip(
        data.health?.checks.livekit ?? null,
        data.healthReachable,
      ),
    },
  ];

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

      <section
        aria-label={copy.title}
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      >
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardContent className="flex flex-col gap-1 py-4">
              <span className="text-xs font-semibold text-ink-3">
                {stat.label}
              </span>
              <span className="font-mono text-2xl font-bold text-ink">
                {loading ? '—' : stat.value}
              </span>
            </CardContent>
          </Card>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{copy.quickActionsTitle}</CardTitle>
              <CardDescription>{copy.quickActionsSubtitle}</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 pt-4 sm:grid-cols-2">
              <Link
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line bg-paper px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sand focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron"
                to="/sys/users"
              >
                <span className="flex items-center gap-2.5">
                  <Users
                    aria-hidden="true"
                    className="size-[18px] text-indigo"
                    strokeWidth={2}
                  />
                  {copy.openStaffLink}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 text-ink-3"
                  strokeWidth={2}
                />
              </Link>

              <Link
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line bg-paper px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sand focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron"
                to="/sys/settings"
              >
                <span className="flex items-center gap-2.5">
                  <Settings
                    aria-hidden="true"
                    className="size-[18px] text-indigo"
                    strokeWidth={2}
                  />
                  {copy.openSettingsLink}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 text-ink-3"
                  strokeWidth={2}
                />
              </Link>

              <Link
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line bg-paper px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sand focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron"
                to="/sys/audit"
              >
                <span className="flex items-center gap-2.5">
                  <FileText
                    aria-hidden="true"
                    className="size-[18px] text-indigo"
                    strokeWidth={2}
                  />
                  {copy.openAuditLink}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 text-ink-3"
                  strokeWidth={2}
                />
              </Link>

              <Link
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line bg-paper px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sand focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron"
                to="/sys/status"
              >
                <span className="flex items-center gap-2.5">
                  <Activity
                    aria-hidden="true"
                    className="size-[18px] text-indigo"
                    strokeWidth={2}
                  />
                  {copy.openStatusLink}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 text-ink-3"
                  strokeWidth={2}
                />
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle>{copy.recentChangesTitle}</CardTitle>
                <CardDescription>{copy.recentChangesSubtitle}</CardDescription>
              </div>
              <Button asChild size="sm" variant="secondary">
                <Link to="/sys/audit">{copy.openAuditLink}</Link>
              </Button>
            </CardHeader>
            <CardContent className="pt-4">
              {loading ? (
                <p className="text-sm text-ink-3">{en.common.loading}</p>
              ) : data.recentAudit.length === 0 ? (
                <p className="text-sm text-ink-2">{copy.recentChangesEmpty}</p>
              ) : (
                <ul className="divide-y divide-sand">
                  {data.recentAudit.map((entry) => {
                    const timestamp = formatAuditTimestamp(entry.occurredAt);
                    const actorName =
                      entry.actor.name ??
                      (entry.actor.kind === 'SYSTEM'
                        ? en.admin.audit.actorSystem
                        : en.admin.audit.actorService);
                    return (
                      <li
                        className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                        key={entry.id}
                      >
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-sm font-semibold text-ink">
                            {formatAuditAction(entry.action)}
                          </span>
                          <span className="text-[13px] text-ink-2">
                            {actorName}
                            {entry.classroom
                              ? ` · ${entry.classroom.title}`
                              : entry.scope
                                ? ` · ${entry.scope.name}`
                                : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <StatusChip
                            label={formatAuditOutcome(entry.outcome)}
                            tone={getAuditOutcomeTone(entry.outcome)}
                          />
                          <span className="font-mono text-xs text-ink-3">
                            {timestamp.full}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{copy.defaultsSummaryTitle}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 pt-4">
              {loading ? (
                <p className="text-sm text-ink-3">{en.common.loading}</p>
              ) : data.settings ? (
                <>
                  <dl className="flex flex-col gap-2.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-ink-2">{copy.defaultsSeatsLabel}</dt>
                      <dd className="font-mono font-semibold text-ink">
                        {data.settings.defaultCapacity}{' '}
                        {copy.defaultsSeatsSuffix}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-ink-2">
                        {copy.defaultsAdmissionLabel}
                      </dt>
                      <dd className="font-semibold text-ink">
                        {data.settings.defaultAdmissionMode === 'MANUAL'
                          ? en.classroom.admissionManualLabel
                          : en.classroom.admissionAutoLabel}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-ink-2">
                        {copy.defaultsStudentRefLabel}
                      </dt>
                      <dd className="font-semibold text-ink">
                        {data.settings.askStudentReference
                          ? copy.defaultsStudentRefOn
                          : copy.defaultsStudentRefOff}
                      </dd>
                    </div>
                  </dl>
                  <p className="border-t border-sand pt-3 text-xs text-ink-3">
                    {data.settings.updatedBy
                      ? `${copy.defaultsUpdatedPrefix} ${formatAdminDateTime(data.settings.updatedAt)} · ${data.settings.updatedBy.fullName}`
                      : copy.defaultsNeverUpdated}
                  </p>
                </>
              ) : (
                <p className="text-sm text-ink-2">
                  {en.admin.common.loadErrorTitle}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{copy.servicesTitle}</CardTitle>
              <CardDescription>{copy.servicesSubtitle}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 pt-4">
              {loading ? (
                <p className="text-sm text-ink-3">{en.common.loading}</p>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {serviceRows.map((row) => (
                    <li
                      className="flex items-center justify-between gap-2 text-sm"
                      key={row.label}
                    >
                      <span className="text-ink-2">{row.label}</span>
                      <StatusChip label={row.chip.label} tone={row.chip.tone} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card variant="quiet">
            <CardHeader>
              <CardTitle>{copy.boundaryNoteTitle}</CardTitle>
              <CardDescription>{copy.boundaryNoteBody}</CardDescription>
            </CardHeader>
            <CardContent className="pt-2" />
          </Card>
        </div>
      </div>
    </div>
  );
}
