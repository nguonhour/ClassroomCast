import type { DependencyStatus, HealthResponse } from '@classroomcast/shared';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { apiUrl, livekitUrl } from '@/shared/config/env';
import { en } from '@/shared/i18n/en';
import { apiFetch } from '@/shared/lib/api-client';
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

type ServiceKey = keyof HealthResponse['checks'];

const SERVICE_KEYS: readonly ServiceKey[] = ['database', 'redis', 'livekit'];

function getServiceStatusView(
  key: ServiceKey,
  status: DependencyStatus | null,
  loading: boolean,
): { label: string; tone: StatusTone; note: string } {
  const copy = en.home.services[key];

  if (loading) {
    return {
      label: en.status.service.checking,
      tone: 'info',
      note: en.status.service.checking,
    };
  }

  if (status === 'up') {
    return {
      label: en.status.service.running,
      tone: 'success',
      note: copy.upNote,
    };
  }

  if (status === 'down') {
    return {
      label: en.status.service.down,
      tone: 'danger',
      note: copy.downNote,
    };
  }

  return {
    label: en.status.service.notChecked,
    tone: 'neutral',
    note: copy.idleNote,
  };
}

export function SystemStatusPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function checkServices() {
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch('/health');
      const result = (await response.json()) as HealthResponse;
      setHealth(result);
      if (!response.ok) {
        setError(`HTTP ${response.status}`);
      }
    } catch {
      setHealth(null);
      setError(en.home.apiUnreachableHint);
    } finally {
      setLoading(false);
    }
  }

  const overallStatus = loading
    ? { label: en.status.service.checking, tone: 'info' as const }
    : health?.status === 'ok'
      ? { label: en.status.service.ready, tone: 'success' as const }
      : health?.status === 'degraded' || error
        ? { label: en.status.service.degraded, tone: 'danger' as const }
        : { label: en.status.service.notChecked, tone: 'neutral' as const };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.home.eyebrow}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {en.home.title}
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-5 text-ink-2">
            {en.home.subtitle}
          </p>
        </div>

        <Button
          disabled={!apiUrl}
          loading={loading}
          onClick={checkServices}
          variant="hero"
        >
          {!loading && (
            <RefreshCw
              aria-hidden="true"
              className="size-[18px]"
              strokeWidth={2}
            />
          )}
          {loading ? en.home.checkingButton : en.home.checkButton}
        </Button>
      </header>

      {error && (
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex flex-col gap-1">
              <p className="text-[15px] font-semibold text-ink">
                {en.home.apiUnreachableTitle}
              </p>
              <p className="text-sm text-ink-2">{en.home.apiUnreachableHint}</p>
            </div>
            <Button
              disabled={!apiUrl}
              loading={loading}
              onClick={checkServices}
              size="sm"
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {en.home.checkSectionEyebrow}
            </p>
            <CardTitle>{en.home.checkSectionTitle}</CardTitle>
          </div>
          <div aria-live="polite">
            <StatusChip label={overallStatus.label} tone={overallStatus.tone} />
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {SERVICE_KEYS.map((key) => {
              const service = getServiceStatusView(
                key,
                health ? health.checks[key] : null,
                loading,
              );
              return (
                <div
                  className="flex flex-col gap-2 rounded-lg bg-paper p-4"
                  key={key}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {en.home.services[key].name}
                    </span>
                    <StatusChip label={service.label} tone={service.tone} />
                  </div>
                  <p className="text-[13px] leading-[19px] text-ink-2">
                    {service.note}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-sand pt-4 text-[13px] text-ink-3">
            <span>
              {en.home.apiAddressLabel}:{' '}
              <code className="font-mono text-ink-2">
                {apiUrl || en.home.apiNotConfigured}
              </code>
            </span>
            <span>
              {en.home.mediaAddressLabel}:{' '}
              <code className="font-mono text-ink-2">
                {livekitUrl || en.home.mediaNotConfigured}
              </code>
            </span>
          </div>
        </CardContent>
      </Card>

      <Card variant="quiet">
        <CardHeader>
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.home.nextStepsEyebrow}
          </p>
          <CardTitle>{en.home.nextStepsTitle}</CardTitle>
          <CardDescription>{en.home.nextStepsNote}</CardDescription>
        </CardHeader>
        <CardContent className="pt-3">
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-2">
            <li>{en.home.nextSteps.auth}</li>
            <li>{en.home.nextSteps.classrooms}</li>
            <li>{en.home.nextSteps.waitingRoom}</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
