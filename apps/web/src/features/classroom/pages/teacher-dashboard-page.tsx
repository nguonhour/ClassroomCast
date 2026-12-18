import type { DependencyStatus, HealthResponse } from '@classroomcast/shared';
import { MonitorUp, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import { en } from '@/shared/i18n/en';
import { apiFetch } from '@/shared/lib/api-client';
import {
  Button,
  Card,
  CardContent,
  StatusChip,
  type StatusTone,
} from '@/shared/ui';
import { useClassrooms } from '../classroom-context';
import { ClassroomCard } from '../components/classroom-card';
import { ClassroomList } from '../components/classroom-list';

type ServiceKey = keyof HealthResponse['checks'];
const SERVICE_KEYS: readonly ServiceKey[] = ['database', 'redis', 'livekit'];

function getServiceTone(
  status: DependencyStatus | null,
  checking: boolean,
): { label: string; tone: StatusTone } {
  if (checking) {
    return { label: en.status.service.checking, tone: 'info' };
  }
  if (status === 'up') {
    return { label: en.status.service.running, tone: 'success' };
  }
  if (status === 'down') {
    return { label: en.status.service.down, tone: 'danger' };
  }
  return { label: en.status.service.notChecked, tone: 'neutral' };
}

/**
 * UI03 · Teacher dashboard (TeacherHome.dc.html) — T13.20.
 * Shows greeting + single saffron "New class" CTA, active class highlight,
 * live local server readiness check, and recent classrooms from the API.
 */
export function TeacherDashboardPage() {
  const { user } = useAuth();
  const { classrooms, loadStatus, refreshClassrooms } = useClassrooms();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(true);

  async function fetchHealth(): Promise<HealthResponse> {
    try {
      const response = await apiFetch('/health');
      return (await response.json()) as HealthResponse;
    } catch {
      return {
        status: 'degraded',
        checks: { database: 'down', redis: 'down', livekit: 'down' },
      };
    }
  }

  async function runHealthCheck() {
    setCheckingHealth(true);
    const data = await fetchHealth();
    setHealth(data);
    setCheckingHealth(false);
  }

  useEffect(() => {
    let active = true;
    void fetchHealth().then((data) => {
      if (!active) return;
      setHealth(data);
      setCheckingHealth(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const activeClass =
    classrooms.find((c) => c.classroomState === 'OPEN') ??
    classrooms.find((c) => c.classroomState === 'ENDING') ??
    classrooms.find((c) => c.classroomState === 'CREATED') ??
    null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.classroom.dashboard.eyebrow}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {en.classroom.dashboard.greetingPrefix}{' '}
            {user?.fullName ?? en.roles.TCH.name}
          </h1>
        </div>

        <Button asChild variant="hero">
          <Link to="/teacher/classes/new">
            <Plus aria-hidden="true" className="size-[18px]" strokeWidth={2} />
            {en.classroom.newClassButton}
          </Link>
        </Button>
      </header>

      {loadStatus === 'not_implemented' && (
        <Card role="status" variant="info">
          <CardContent className="flex flex-col items-start gap-3">
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-ink">
                {en.classroom.apiNotReadyTitle}
              </p>
              <p className="text-sm leading-relaxed text-ink-2">
                {en.classroom.apiNotReadyBody}
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button asChild size="sm" variant="primary">
                <Link to="/teacher/screen-share">
                  <MonitorUp
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={2}
                  />
                  {en.classroom.openScreenShareButton}
                </Link>
              </Button>
              <Button
                onClick={() => void refreshClassrooms()}
                size="sm"
                variant="secondary"
              >
                <RefreshCw
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
                {en.common.tryAgain}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {loadStatus === 'error' && (
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <p className="text-sm font-semibold text-ink">
                {en.classroom.apiErrorTitle}
              </p>
              <p className="text-sm text-ink-2">{en.classroom.apiErrorBody}</p>
            </div>
            <Button
              onClick={() => void refreshClassrooms()}
              size="sm"
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      )}

      {activeClass && (
        <ClassroomCard
          classroom={activeClass}
          eyebrow={`${en.classroom.dashboard.activeClassEyebrow} · ${activeClass.scopeName}`}
        />
      )}

      {/* Local readiness check matching TeacherHome.dc.html */}
      <Card aria-labelledby="readiness-heading">
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                {en.classroom.dashboard.readinessEyebrow}
              </p>
              <h2
                className="text-[17px] leading-6 font-semibold text-ink"
                id="readiness-heading"
              >
                {en.classroom.dashboard.readinessTitle}
              </h2>
            </div>

            <Button
              loading={checkingHealth}
              onClick={runHealthCheck}
              size="sm"
              variant="secondary"
            >
              {!checkingHealth && (
                <RefreshCw
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
              )}
              {checkingHealth
                ? en.classroom.dashboard.checkingLabel
                : en.classroom.dashboard.checkAgainButton}
            </Button>
          </div>

          <div
            aria-live="polite"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            {SERVICE_KEYS.map((key) => {
              const status = health ? health.checks[key] : null;
              const chip = getServiceTone(status, checkingHealth);
              const note = checkingHealth
                ? en.status.service.checking
                : status === 'up'
                  ? en.home.services[key].upNote
                  : status === 'down'
                    ? en.home.services[key].downNote
                    : en.home.services[key].idleNote;

              return (
                <div
                  className="flex flex-col gap-1.5 rounded-[10px] bg-paper p-3.5"
                  key={key}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {en.home.services[key].name}
                    </span>
                    <StatusChip label={chip.label} tone={chip.tone} />
                  </div>
                  <p className="text-xs leading-relaxed text-ink-2">{note}</p>
                </div>
              );
            })}

            <div className="flex flex-col gap-1.5 rounded-[10px] bg-paper p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-ink">
                  {en.classroom.dashboard.capacityTitle}
                </span>
                <StatusChip
                  label={en.classroom.dashboard.capacityChip}
                  tone="neutral"
                />
              </div>
              <p className="text-xs leading-relaxed text-ink-2">
                {en.classroom.dashboard.capacityNote}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {(loadStatus === 'loading' || loadStatus === 'ready') && (
        <section
          aria-labelledby="all-classes-heading"
          className="flex flex-col gap-3"
        >
          <h2
            className="text-[17px] leading-6 font-semibold text-ink"
            id="all-classes-heading"
          >
            {en.classroom.dashboard.recentHeading}
          </h2>
          <ClassroomList
            classrooms={classrooms}
            loading={loadStatus === 'loading'}
          />
        </section>
      )}
    </div>
  );
}
