import type {
  DomainProbeResult,
  EnforcementHealthResponse,
  PolicyOperationStatusResponse,
  PolicyProfileRecord,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  formatTime24,
  getPolicyUiStatusDisplay,
} from '../policy-status-helpers';
import {
  applyScopePolicyApi,
  getEnforcementHealthApi,
  getScopePolicyStatusApi,
  listPolicyProfilesApi,
  reconcileScopePolicyApi,
  restoreScopePolicyApi,
} from '../restrictions-api';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const NET_SCOPE_STORAGE_KEY = 'classroomcast:netScopeId';

type DurationChoice = '90' | '120' | 'today17';

function readStoredScopeId(): string {
  try {
    return window.sessionStorage.getItem(NET_SCOPE_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function storeScopeId(scopeId: string): void {
  try {
    window.sessionStorage.setItem(NET_SCOPE_STORAGE_KEY, scopeId);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

function computeExpiresAtIso(choice: DurationChoice): string {
  const now = new Date();
  if (choice === '90') {
    return new Date(now.getTime() + 90 * 60_000).toISOString();
  }
  if (choice === 'today17') {
    const target = new Date(now);
    target.setHours(17, 0, 0, 0);
    if (target.getTime() > now.getTime() + 5 * 60_000) {
      return target.toISOString();
    }
  }
  return new Date(now.getTime() + 120 * 60_000).toISOString();
}

function formatProbeValue(probe: DomainProbeResult | null): string {
  if (!probe) return en.restrictions.statusPanel.checkNotRun;
  if (probe.observed === 'ERROR') return en.restrictions.statusPanel.probeError;
  if (probe.expected === 'BLOCKED') {
    return probe.passed
      ? en.restrictions.statusPanel.probeBlocked
      : en.restrictions.statusPanel.probeOpenedUnexpectedly;
  }
  return probe.passed
    ? en.restrictions.statusPanel.probeAllowed
    : en.restrictions.statusPanel.probeBlockedUnexpectedly;
}

function mergeOperationStatus(
  prev: ScopePolicyStatusResponse | null,
  opRes: PolicyOperationStatusResponse,
): ScopePolicyStatusResponse {
  return {
    scopeId: opRes.scopeId,
    scopeName: prev?.scopeName ?? opRes.scopeId,
    adapterType: prev?.adapterType ?? 'ADGUARD_HOME',
    networkSelector: prev?.networkSelector ?? '',
    uiStatus: opRes.uiStatus,
    statusFlags: opRes.statusFlags,
    desired: opRes.desired,
    lease: opRes.lease,
    latestOperation: opRes.operation,
    verification: opRes.verification,
  };
}

/**
 * UI16b · Apply and verify (`/net/apply`) — NET / SYS scope policy enforcement
 * workflow wired to `PolicyEnforcementController` (`PR #66/#67/#81`).
 *
 * Lets a network administrator inspect a scope, apply and verify an approved
 * restriction profile for a class, run verification/reconciliation checks, and
 * restore baseline network rules safely (`BR06`, `BR09`, `BR11`, `BR12`).
 */
export function NetApplyPage() {
  const initialStored = readStoredScopeId();
  const [scopeInput, setScopeInput] = useState(initialStored);
  const [activeScopeId, setActiveScopeId] = useState(
    UUID_PATTERN.test(initialStored.trim())
      ? initialStored.trim().toLowerCase()
      : '',
  );
  const [scopeInputError, setScopeInputError] = useState<string | null>(null);

  const [loadState, setLoadState] = useState<
    'idle' | 'loading' | 'ready' | 'forbidden' | 'not_found' | 'error'
  >(UUID_PATTERN.test(initialStored.trim()) ? 'loading' : 'idle');
  const [statusData, setStatusData] =
    useState<ScopePolicyStatusResponse | null>(null);
  const [health, setHealth] = useState<EnforcementHealthResponse | null>(null);
  const [profiles, setProfiles] = useState<PolicyProfileRecord[]>([]);

  const [classroomIdInput, setClassroomIdInput] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [duration, setDuration] = useState<DurationChoice>('120');

  const [busyAction, setBusyAction] = useState<
    'apply' | 'check' | 'retry' | 'restore' | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const loadScope = useCallback(async (scopeId: string) => {
    setLoadState('loading');
    setActionError(null);
    setActionNotice(null);

    const [statusRes, healthRes, profilesRes] = await Promise.all([
      getScopePolicyStatusApi(scopeId),
      getEnforcementHealthApi(),
      listPolicyProfilesApi({ status: 'ACTIVE', scopeId }),
    ]);

    if (healthRes.status === 'ok') {
      setHealth(healthRes.health);
    } else {
      setHealth(null);
    }

    if (profilesRes.status === 'ok') {
      setProfiles(profilesRes.profiles);
    } else {
      setProfiles([]);
    }

    if (statusRes.status === 'ok') {
      const next = statusRes.data;
      setStatusData(next);
      setActiveScopeId(scopeId);
      storeScopeId(scopeId);
      setClassroomIdInput(
        next.desired?.classroomSessionId ??
          next.lease?.classroomSessionId ??
          '',
      );
      if (next.desired?.policyProfileId) {
        setSelectedProfileId(next.desired.policyProfileId);
      } else if (
        profilesRes.status === 'ok' &&
        profilesRes.profiles.length > 0
      ) {
        setSelectedProfileId(profilesRes.profiles[0].id);
      } else {
        setSelectedProfileId('');
      }
      setLoadState('ready');
      return;
    }

    setStatusData(null);
    if (statusRes.status === 'forbidden') setLoadState('forbidden');
    else if (statusRes.status === 'not_found') setLoadState('not_found');
    else setLoadState('error');
  }, []);

  useEffect(() => {
    if (!activeScopeId) return;
    let cancelled = false;
    void Promise.all([
      getScopePolicyStatusApi(activeScopeId),
      getEnforcementHealthApi(),
      listPolicyProfilesApi({ status: 'ACTIVE', scopeId: activeScopeId }),
    ]).then(([statusRes, healthRes, profilesRes]) => {
      if (cancelled) return;
      setHealth(healthRes.status === 'ok' ? healthRes.health : null);
      setProfiles(profilesRes.status === 'ok' ? profilesRes.profiles : []);
      if (statusRes.status === 'ok') {
        const next = statusRes.data;
        setStatusData(next);
        setClassroomIdInput(
          next.desired?.classroomSessionId ??
            next.lease?.classroomSessionId ??
            '',
        );
        if (next.desired?.policyProfileId) {
          setSelectedProfileId(next.desired.policyProfileId);
        } else if (
          profilesRes.status === 'ok' &&
          profilesRes.profiles.length > 0
        ) {
          setSelectedProfileId(profilesRes.profiles[0].id);
        }
        setLoadState('ready');
      } else if (statusRes.status === 'forbidden') {
        setLoadState('forbidden');
      } else if (statusRes.status === 'not_found') {
        setLoadState('not_found');
      } else {
        setLoadState('error');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeScopeId]);

  function handleLoadSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = scopeInput.trim().toLowerCase();
    if (!UUID_PATTERN.test(normalized)) {
      setScopeInputError(en.restrictions.editor.scopeInvalidUuidError);
      return;
    }
    setScopeInputError(null);
    void loadScope(normalized);
  }

  async function handleApply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeScopeId) return;
    setActionError(null);
    setActionNotice(null);

    const trimmedClassroomId = classroomIdInput.trim().toLowerCase();
    if (!UUID_PATTERN.test(trimmedClassroomId)) {
      setActionError(en.restrictions.netApply.invalidClassroomIdError);
      return;
    }
    if (!selectedProfileId) {
      setActionError(en.restrictions.netApply.profileRequiredError);
      return;
    }

    setBusyAction('apply');
    const result = await applyScopePolicyApi(activeScopeId, {
      classroomSessionId: trimmedClassroomId,
      policyProfileId: selectedProfileId,
      expiresAt: computeExpiresAtIso(duration),
    });
    setBusyAction(null);

    if (result.status === 'ok') {
      setStatusData((prev) => mergeOperationStatus(prev, result.data));
      if (result.data.uiStatus === 'VERIFIED') {
        setActionNotice(en.restrictions.netApply.appliedVerifiedNotice);
      } else {
        setActionError(en.restrictions.netApply.applyNotVerifiedWarning);
      }
      return;
    }

    setActionError(
      result.message ?? en.restrictions.statusPanel.actionFailedFallback,
    );
  }

  async function handleReconcile(retry: boolean) {
    if (!activeScopeId) return;
    setActionError(null);
    setActionNotice(null);
    setBusyAction(retry ? 'retry' : 'check');

    const result = await reconcileScopePolicyApi(activeScopeId, {
      leaseId: statusData?.lease?.id,
      retry,
    });
    setBusyAction(null);

    if (result.status === 'ok') {
      setStatusData((prev) => mergeOperationStatus(prev, result.data));
      setActionNotice(en.restrictions.netApply.reconcileDoneNotice);
      return;
    }
    setActionError(
      result.message ?? en.restrictions.statusPanel.actionFailedFallback,
    );
  }

  async function handleRestore() {
    if (!activeScopeId) return;
    setActionError(null);
    setActionNotice(null);
    setBusyAction('restore');

    const result = await restoreScopePolicyApi(activeScopeId, {
      leaseId: statusData?.lease?.id,
    });
    setBusyAction(null);

    if (result.status === 'ok') {
      setStatusData((prev) => mergeOperationStatus(prev, result.data));
      if (result.data.uiStatus === 'RESTORED') {
        setActionNotice(en.restrictions.netApply.restoredVerifiedNotice);
      } else {
        setActionError(en.restrictions.netApply.restoreNotConfirmedWarning);
      }
      return;
    }
    setActionError(
      result.message ?? en.restrictions.statusPanel.actionFailedFallback,
    );
  }

  const display = statusData
    ? getPolicyUiStatusDisplay(statusData.uiStatus)
    : null;
  const hasActiveLease = Boolean(
    statusData?.lease && statusData.lease.leaseState !== 'RESTORED',
  );
  const currentStep =
    busyAction !== null
      ? 2
      : statusData &&
          ['VERIFIED', 'DEGRADED', 'FAILED', 'RESTORED', 'UNRESOLVED'].includes(
            statusData.uiStatus,
          )
        ? 3
        : 1;

  const filterHealthChip =
    health?.status === 'up'
      ? {
          tone: 'success' as const,
          label: en.restrictions.statusPanel.filterHealthUp,
        }
      : health?.status === 'degraded'
        ? {
            tone: 'warning' as const,
            label: en.restrictions.statusPanel.filterHealthDegraded,
          }
        : health?.status === 'down'
          ? {
              tone: 'danger' as const,
              label: en.restrictions.statusPanel.filterHealthDown,
            }
          : null;

  const verification = statusData?.verification ?? null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.roles.NET.code}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {en.restrictions.netApply.title}
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-ink-2">
            {en.restrictions.netApply.subtitle}
          </p>
        </div>

        {activeScopeId ? (
          <Button
            disabled={loadState === 'loading' || busyAction !== null}
            onClick={() => void loadScope(activeScopeId)}
            type="button"
            variant="secondary"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn(
                'h-4 w-4',
                loadState === 'loading' && 'animate-spin',
              )}
            />
            {en.restrictions.statusPanel.refreshButton}
          </Button>
        ) : null}
      </header>

      {/* Step indicator (UI16b AdminApply.dc.html) */}
      <ol
        aria-label={en.restrictions.netApply.stepsAriaLabel}
        className="flex flex-wrap gap-2"
      >
        {[
          { step: 1, label: en.restrictions.netApply.step1 },
          { step: 2, label: en.restrictions.netApply.step2 },
          { step: 3, label: en.restrictions.netApply.step3 },
        ].map((item) => {
          const tone =
            currentStep === item.step
              ? 'info'
              : currentStep > item.step
                ? 'success'
                : 'neutral';
          return (
            <li key={item.step}>
              <StatusChip
                aria-current={currentStep === item.step ? 'step' : undefined}
                label={item.label}
                tone={tone}
              />
            </li>
          );
        })}
      </ol>

      {/* Step 1A: Network scope lookup */}
      <Card>
        <CardContent className="flex flex-col gap-3">
          <div>
            <h2 className="text-[17px] leading-6 font-semibold text-ink">
              {en.restrictions.netApply.scopeSectionTitle}
            </h2>
            <p className="mt-1 text-sm text-ink-2">
              {en.restrictions.netApply.scopeSectionHint}
            </p>
          </div>

          <form
            className="flex flex-wrap items-end gap-3"
            noValidate
            onSubmit={handleLoadSubmit}
          >
            <div className="min-w-[240px] flex-1">
              <label
                className="mb-1.5 block text-sm font-semibold text-ink"
                htmlFor="net-apply-scope-id"
              >
                {en.restrictions.editor.scopeInputLabel}
              </label>
              <input
                aria-invalid={Boolean(scopeInputError)}
                className={cn(
                  'min-h-[44px] w-full rounded-[8px] border bg-surface px-3 font-mono text-sm text-ink placeholder:text-ink-3 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron',
                  scopeInputError ? 'border-danger' : 'border-line',
                )}
                id="net-apply-scope-id"
                onChange={(e) => {
                  setScopeInput(e.target.value);
                  setScopeInputError(null);
                }}
                placeholder={en.restrictions.editor.scopeInputPlaceholder}
                type="text"
                value={scopeInput}
              />
            </div>
            <Button
              disabled={loadState === 'loading'}
              type="submit"
              variant="primary"
            >
              {loadState === 'loading'
                ? en.restrictions.netApply.loadingScopeButton
                : en.restrictions.netApply.loadScopeButton}
            </Button>
          </form>

          {scopeInputError ? (
            <p className="text-xs font-semibold text-danger" role="alert">
              {scopeInputError}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {loadState === 'forbidden' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {en.restrictions.statusPanel.scopeForbidden}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'not_found' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {en.restrictions.netApply.scopeNotFoundError}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'error' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {en.restrictions.statusPanel.statusUnavailable}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'ready' && statusData && display ? (
        <>
          {/* Scope live state & verification summary */}
          <Card>
            <CardContent aria-live="polite" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {statusData.scopeName}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                    <span className="font-mono">
                      {statusData.networkSelector}
                    </span>
                    {filterHealthChip ? (
                      <>
                        <span>·</span>
                        <span>
                          {en.restrictions.statusPanel.filterHealthLabel}:
                        </span>
                        <StatusChip
                          label={filterHealthChip.label}
                          tone={filterHealthChip.tone}
                        />
                      </>
                    ) : null}
                  </div>
                </div>

                <StatusChip label={display.label} tone={display.tone} />
              </div>

              {health && health.status !== 'up' ? (
                <div
                  className="rounded-[10px] border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-ink"
                  role="alert"
                >
                  <p className="font-semibold text-ink">
                    {en.restrictions.statusPanel.filterHealthWarning}
                  </p>
                  {health.message ? (
                    <p className="mt-1 font-mono text-xs text-ink-2">
                      {health.message}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {actionNotice ? (
                <div
                  className="flex items-start gap-2.5 rounded-[10px] border border-success/30 bg-success-soft px-4 py-3 text-sm font-semibold text-success"
                  role="status"
                >
                  <CheckCircle2
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>{actionNotice}</span>
                </div>
              ) : null}

              {actionError ? (
                <div
                  className="flex items-start gap-2.5 rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
                  role="alert"
                >
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>{actionError}</span>
                </div>
              ) : null}

              {/* Authoritative verification grid */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[10px] bg-paper px-3.5 py-2.5">
                  <p className="text-sm font-semibold text-ink">
                    {verification?.readBack
                      ? verification.readBack.passed
                        ? en.restrictions.statusPanel.checkReadBackMatch
                        : en.restrictions.statusPanel.checkReadBackMismatch
                      : en.restrictions.statusPanel.checkNotRun}
                  </p>
                  <p className="text-xs text-ink-3">
                    {en.restrictions.statusPanel.checkReadBackLabel}
                  </p>
                </div>

                <div className="rounded-[10px] bg-paper px-3.5 py-2.5">
                  <p className="text-sm font-semibold text-ink">
                    {formatProbeValue(verification?.blockedDomainCheck ?? null)}
                  </p>
                  <p className="text-xs text-ink-3">
                    {en.restrictions.statusPanel.checkBlockedLabel}
                  </p>
                </div>

                <div className="rounded-[10px] bg-paper px-3.5 py-2.5">
                  <p className="text-sm font-semibold text-ink">
                    {formatProbeValue(
                      verification?.allowedExceptionCheck ?? null,
                    )}
                  </p>
                  <p className="text-xs text-ink-3">
                    {en.restrictions.statusPanel.checkAllowedLabel}
                  </p>
                </div>

                <div className="rounded-[10px] bg-paper px-3.5 py-2.5">
                  <p className="text-sm font-semibold text-ink">
                    {verification?.restoreBaselineMatched === true
                      ? en.restrictions.statusPanel.checkRestoreBaselineMatched
                      : verification?.restoreBaselineMatched === false
                        ? en.restrictions.statusPanel
                            .checkRestoreBaselineUnconfirmed
                        : en.restrictions.statusPanel.checkNotRun}
                  </p>
                  <p className="text-xs text-ink-3">
                    {en.restrictions.statusPanel.checkRestoreBaselineLabel}
                  </p>
                </div>
              </div>

              {statusData.latestOperation ? (
                <p className="font-mono text-xs text-ink-3">
                  {en.restrictions.statusPanel.operationRefPrefix}{' '}
                  {statusData.latestOperation.operationId}
                  {verification?.checkedAt
                    ? ` · ${en.restrictions.statusPanel.checkedAtPrefix} ${formatTime24(verification.checkedAt)}`
                    : ''}
                </p>
              ) : null}

              {/* Safe reconcile / restore actions when a lease exists */}
              {hasActiveLease ? (
                <div className="flex flex-col gap-2 border-t border-sand pt-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleReconcile(false)}
                      type="button"
                      variant="secondary"
                    >
                      <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                      {busyAction === 'check'
                        ? en.restrictions.statusPanel.retryingCheckButton
                        : en.restrictions.netApply.runCheckButton}
                    </Button>

                    {statusData.uiStatus === 'DEGRADED' ||
                    statusData.uiStatus === 'FAILED' ||
                    statusData.uiStatus === 'UNRESOLVED' ? (
                      <Button
                        disabled={busyAction !== null}
                        onClick={() => void handleReconcile(true)}
                        type="button"
                        variant="primary"
                      >
                        <RefreshCw aria-hidden="true" className="h-4 w-4" />
                        {busyAction === 'retry'
                          ? en.restrictions.statusPanel.applyingButton
                          : en.restrictions.netApply.retryApplyButton}
                      </Button>
                    ) : null}

                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleRestore()}
                      type="button"
                      variant="danger"
                    >
                      <RotateCcw aria-hidden="true" className="h-4 w-4" />
                      {busyAction === 'restore'
                        ? en.restrictions.statusPanel.restoringButton
                        : en.restrictions.statusPanel.restoreButton}
                    </Button>

                    <Link
                      className="inline-flex min-h-[44px] items-center rounded-[8px] border border-line bg-surface px-4 text-sm font-semibold text-ink hover:bg-sand focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                      to="/net/diagnostics"
                    >
                      {en.nav.diagnosticsAndRecovery}
                    </Link>
                  </div>
                  <p className="text-xs text-ink-3">
                    {en.restrictions.statusPanel.safeRetryHint}
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Step 1B: Choose class, profile, and expiry to apply & verify */}
          <Card>
            <CardContent>
              <form
                className="flex flex-col gap-4"
                noValidate
                onSubmit={handleApply}
              >
                <div>
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {en.restrictions.netApply.applyFormTitle}
                  </h2>
                  <p className="mt-1 text-sm text-ink-2">
                    {statusData.desired
                      ? `${en.restrictions.netApply.detectedDesiredPrefix} ${statusData.desired.policyProfileName} v${statusData.desired.versionNumber}.`
                      : en.restrictions.netApply.applyFormHint}
                  </p>
                </div>

                <div>
                  <label
                    className="mb-1.5 block text-sm font-semibold text-ink"
                    htmlFor="net-apply-classroom-id"
                  >
                    {en.restrictions.netApply.classroomIdLabel}
                  </label>
                  <input
                    className="min-h-[44px] w-full rounded-[8px] border border-line bg-surface px-3 font-mono text-sm text-ink placeholder:text-ink-3 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                    id="net-apply-classroom-id"
                    onChange={(e) => setClassroomIdInput(e.target.value)}
                    placeholder={
                      en.restrictions.netApply.classroomIdPlaceholder
                    }
                    type="text"
                    value={classroomIdInput}
                  />
                  <p className="mt-1 text-xs text-ink-3">
                    {en.restrictions.netApply.classroomIdHint}
                  </p>
                </div>

                <div>
                  <label
                    className="mb-1.5 block text-sm font-semibold text-ink"
                    htmlFor="net-apply-profile"
                  >
                    {en.restrictions.netApply.profileLabel}
                  </label>
                  <select
                    className="min-h-[44px] w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                    id="net-apply-profile"
                    onChange={(e) => setSelectedProfileId(e.target.value)}
                    value={selectedProfileId}
                  >
                    {profiles.length === 0 ? (
                      <option value="">
                        {en.restrictions.netApply.noProfilesOption}
                      </option>
                    ) : (
                      profiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name} · v{profile.versionNumber}
                        </option>
                      ))
                    )}
                  </select>
                  <p className="mt-1 text-xs text-ink-3">
                    {en.restrictions.netApply.profileHint}
                  </p>
                </div>

                <div>
                  <label
                    className="mb-1.5 block text-sm font-semibold text-ink"
                    htmlFor="net-apply-duration"
                  >
                    {en.restrictions.netApply.durationLabel}
                  </label>
                  <select
                    className="min-h-[44px] w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                    id="net-apply-duration"
                    onChange={(e) =>
                      setDuration(e.target.value as DurationChoice)
                    }
                    value={duration}
                  >
                    <option value="90">
                      {en.restrictions.netApply.duration90}
                    </option>
                    <option value="120">
                      {en.restrictions.netApply.duration120}
                    </option>
                    <option value="today17">
                      {en.restrictions.netApply.durationToday17}
                    </option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    disabled={
                      busyAction !== null ||
                      !selectedProfileId ||
                      !classroomIdInput.trim()
                    }
                    type="submit"
                    variant="hero"
                  >
                    <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                    {busyAction === 'apply'
                      ? en.restrictions.statusPanel.applyingButton
                      : en.restrictions.netApply.applyButton}
                  </Button>
                  <Link
                    className="inline-flex min-h-[44px] items-center rounded-[8px] border border-line bg-surface px-4 text-sm font-semibold text-ink hover:bg-sand focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                    to="/net/profiles"
                  >
                    {en.nav.restrictionProfiles}
                  </Link>
                </div>
              </form>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
