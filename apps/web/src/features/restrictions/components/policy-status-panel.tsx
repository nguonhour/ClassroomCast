import type {
  ClassroomRecord,
  DomainProbeResult,
  EnforcementHealthResponse,
  PolicyOperationStatusResponse,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { AlertTriangle, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/features/auth/auth-context';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  formatTime24,
  getPolicyUiStatusDisplay,
} from '../policy-status-helpers';
import {
  applyScopePolicyApi,
  getEnforcementHealthApi,
  getScopePolicyStatusApi,
  reconcileScopePolicyApi,
  restoreScopePolicyApi,
} from '../restrictions-api';

export interface PolicyStatusPanelProps {
  classroom: ClassroomRecord;
  onStatusUpdated?: (status: ScopePolicyStatusResponse) => void;
  /**
   * Teacher-authorized restoration retry (`POST /api/sessions/:id/end`, PR #81)
   * when an ENDED/ENDING classroom still holds an active or unresolved lease.
   */
  onRetryTeacherRestore?: () => Promise<string | null>;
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

function mergeOperationIntoScopeStatus(
  prev: ScopePolicyStatusResponse | null,
  classroom: ClassroomRecord,
  opRes: PolicyOperationStatusResponse,
): ScopePolicyStatusResponse {
  return {
    scopeId: opRes.scopeId,
    scopeName: prev?.scopeName ?? classroom.scopeName,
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
 * Policy enforcement status, failure warning, and restoration progress panel
 * (T16.93, T16.94, T16.95, UI10 TeacherRestrictions.dc.html).
 *
 * - Keeps network restriction state visibly separate from class & sharing (BR05).
 * - Never claims "Restrictions verified" or "Restored · verified" without
 *   authoritative server confirmation (BR09, BR11, BR12, BR14).
 * - Displays safe retry/reconcile/restore actions (BR06).
 */
export function PolicyStatusPanel(props: PolicyStatusPanelProps) {
  return <PolicyStatusPanelInner key={props.classroom.scopeId} {...props} />;
}

function PolicyStatusPanelInner({
  classroom,
  onStatusUpdated,
  onRetryTeacherRestore,
}: PolicyStatusPanelProps) {
  const { user } = useAuth();
  const canOperateScope = Boolean(
    user?.roles.some((role) => role === 'SYS' || role === 'NET'),
  );
  const [statusData, setStatusData] =
    useState<ScopePolicyStatusResponse | null>(null);
  const [health, setHealth] = useState<EnforcementHealthResponse | null>(null);
  const [loadState, setLoadState] = useState<
    'loading' | 'ready' | 'forbidden' | 'error'
  >('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<
    'apply' | 'reconcile' | 'restore' | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchStatus = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (mode === 'initial') setLoadState('loading');
      else setRefreshing(true);

      const [statusRes, healthRes] = await Promise.all([
        getScopePolicyStatusApi(classroom.scopeId),
        getEnforcementHealthApi(),
      ]);

      if (healthRes.status === 'ok') {
        setHealth(healthRes.health);
      } else {
        setHealth(null);
      }

      if (statusRes.status === 'ok') {
        setStatusData(statusRes.data);
        setLoadState('ready');
        onStatusUpdated?.(statusRes.data);
      } else if (statusRes.status === 'forbidden') {
        setStatusData(null);
        setLoadState('forbidden');
      } else {
        setStatusData(null);
        setLoadState('error');
      }

      setRefreshing(false);
    },
    [classroom.scopeId, onStatusUpdated],
  );

  useEffect(() => {
    let active = true;
    void Promise.all([
      getScopePolicyStatusApi(classroom.scopeId),
      getEnforcementHealthApi(),
    ]).then(([statusRes, healthRes]) => {
      if (!active) return;
      if (healthRes.status === 'ok') {
        setHealth(healthRes.health);
      } else {
        setHealth(null);
      }
      if (statusRes.status === 'ok') {
        setStatusData(statusRes.data);
        setLoadState('ready');
        onStatusUpdated?.(statusRes.data);
      } else if (statusRes.status === 'forbidden') {
        setStatusData(null);
        setLoadState('forbidden');
      } else {
        setStatusData(null);
        setLoadState('error');
      }
    });
    return () => {
      active = false;
    };
  }, [classroom.scopeId, onStatusUpdated]);

  async function handleApply() {
    setActionError(null);
    setBusyAction('apply');
    const result = await applyScopePolicyApi(classroom.scopeId, {
      classroomSessionId: classroom.id,
      ...(classroom.policyProfileId
        ? { policyProfileId: classroom.policyProfileId }
        : {}),
    });
    setBusyAction(null);

    if (result.status === 'ok') {
      const merged = mergeOperationIntoScopeStatus(
        statusData,
        classroom,
        result.data,
      );
      setStatusData(merged);
      setLoadState('ready');
      onStatusUpdated?.(merged);
      return;
    }
    setActionError(
      result.message ?? en.restrictions.statusPanel.actionFailedFallback,
    );
    void fetchStatus('refresh');
  }

  async function handleReconcile() {
    setActionError(null);
    setBusyAction('reconcile');
    const result = await reconcileScopePolicyApi(classroom.scopeId, {
      leaseId: statusData?.lease?.id,
      retry: true,
    });
    setBusyAction(null);

    if (result.status === 'ok') {
      const merged = mergeOperationIntoScopeStatus(
        statusData,
        classroom,
        result.data,
      );
      setStatusData(merged);
      setLoadState('ready');
      onStatusUpdated?.(merged);
      return;
    }
    setActionError(
      result.message ?? en.restrictions.statusPanel.actionFailedFallback,
    );
    void fetchStatus('refresh');
  }

  async function handleRestore() {
    setActionError(null);
    setBusyAction('restore');
    if (!canOperateScope && onRetryTeacherRestore) {
      const errorMessage = await onRetryTeacherRestore();
      setBusyAction(null);
      if (errorMessage) {
        setActionError(errorMessage);
      }
      await fetchStatus('refresh');
      return;
    }

    const result = await restoreScopePolicyApi(classroom.scopeId, {
      leaseId: statusData?.lease?.id,
    });
    setBusyAction(null);

    if (result.status === 'ok') {
      const merged = mergeOperationIntoScopeStatus(
        statusData,
        classroom,
        result.data,
      );
      setStatusData(merged);
      setLoadState('ready');
      onStatusUpdated?.(merged);
      return;
    }
    setActionError(
      result.message ?? en.restrictions.statusPanel.actionFailedFallback,
    );
    void fetchStatus('refresh');
  }

  if (loadState === 'loading') {
    return (
      <Card aria-busy="true">
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-ink-2">
            {en.restrictions.statusPanel.loadingStatus}
          </p>
          <div className="h-4 w-56 rounded bg-sand" />
          <div className="h-4 w-full rounded bg-sand" />
        </CardContent>
      </Card>
    );
  }

  if (loadState === 'forbidden') {
    return (
      <Card role="alert" variant="alert">
        <CardContent>
          <p className="text-sm font-semibold text-ink">
            {en.restrictions.statusPanel.scopeForbidden}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (loadState === 'error' || !statusData) {
    return (
      <Card role="alert" variant="warning">
        <CardContent className="flex flex-col items-start gap-3">
          <p className="text-sm leading-relaxed font-semibold text-ink">
            {en.restrictions.statusPanel.statusUnavailable}
          </p>
          <Button
            loading={refreshing}
            onClick={() => void fetchStatus('refresh')}
            size="sm"
            variant="secondary"
          >
            <RefreshCw aria-hidden="true" className="size-4" strokeWidth={2} />
            {en.common.tryAgain}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const uiStatus = statusData.uiStatus;
  const chip = getPolicyUiStatusDisplay(uiStatus);
  const latestAction = statusData.latestOperation?.action ?? null;
  const isUnresolvedApply =
    uiStatus === 'UNRESOLVED' &&
    (latestAction === 'APPLY' || latestAction === 'RECONCILE_APPLY');
  const isFailureState =
    uiStatus === 'DEGRADED' ||
    uiStatus === 'FAILED' ||
    uiStatus === 'UNRESOLVED';
  const isRestoreTrack =
    uiStatus === 'RESTORING' ||
    uiStatus === 'RESTORED' ||
    (uiStatus === 'UNRESOLVED' && !isUnresolvedApply);

  const canApply =
    canOperateScope &&
    classroom.classroomState !== 'ENDED' &&
    Boolean(classroom.policyProfileId) &&
    (uiStatus === 'NOT_APPLIED' ||
      uiStatus === 'DESIRED' ||
      uiStatus === 'FAILED');

  const canReconcile =
    canOperateScope &&
    Boolean(statusData.lease) &&
    (uiStatus === 'DEGRADED' ||
      uiStatus === 'FAILED' ||
      uiStatus === 'UNRESOLVED');

  const isClosingOrEnded =
    classroom.classroomState === 'ENDING' ||
    classroom.classroomState === 'ENDED';
  const canRestore =
    Boolean(statusData.lease) &&
    (uiStatus === 'VERIFIED' ||
      uiStatus === 'DEGRADED' ||
      uiStatus === 'FAILED' ||
      uiStatus === 'UNRESOLVED') &&
    (canOperateScope || (isClosingOrEnded && Boolean(onRetryTeacherRestore)));
  const showOperatorGuidance =
    !canOperateScope &&
    (uiStatus === 'DESIRED' ||
      uiStatus === 'DEGRADED' ||
      uiStatus === 'FAILED' ||
      isUnresolvedApply);

  const readBackLabel = statusData.verification.readBack
    ? statusData.verification.readBack.passed
      ? en.restrictions.statusPanel.checkReadBackMatch
      : en.restrictions.statusPanel.checkReadBackMismatch
    : en.restrictions.statusPanel.checkNotRun;

  const restoreBaselineLabel =
    statusData.verification.restoreBaselineMatched === true
      ? en.restrictions.statusPanel.checkRestoreBaselineMatched
      : statusData.verification.restoreBaselineMatched === false
        ? en.restrictions.statusPanel.checkRestoreBaselineUnconfirmed
        : en.restrictions.statusPanel.checkNotRun;

  const profileSummaryName = statusData.desired
    ? `${statusData.desired.policyProfileName} v${statusData.desired.versionNumber}`
    : classroom.policyProfileName;

  const filterHealthChip = health
    ? health.status === 'up'
      ? {
          label: en.restrictions.statusPanel.filterHealthUp,
          tone: 'success' as const,
        }
      : health.status === 'degraded'
        ? {
            label: en.restrictions.statusPanel.filterHealthDegraded,
            tone: 'warning' as const,
          }
        : {
            label: en.restrictions.statusPanel.filterHealthDown,
            tone: 'danger' as const,
          }
    : null;

  return (
    <Card aria-labelledby="policy-status-heading" aria-live="polite">
      <CardContent className="flex flex-col gap-4">
        {/* Top row: classroom title + exact SKILL.md §4 Network status chip */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2
              className="text-[17px] leading-6 font-semibold text-ink"
              id="policy-status-heading"
            >
              {en.restrictions.statusPanel.headingPrefix} {classroom.title}
            </h2>
            {profileSummaryName && (
              <p className="text-[13px] text-ink-2">
                {en.restrictions.statusPanel.desiredSummaryPrefix}{' '}
                <strong className="font-semibold text-ink">
                  {profileSummaryName}
                </strong>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusChip label={chip.label} tone={chip.tone} />
            <Button
              disabled={busyAction !== null}
              loading={refreshing}
              onClick={() => void fetchStatus('refresh')}
              size="sm"
              variant="secondary"
            >
              <RefreshCw
                aria-hidden="true"
                className="size-3.5"
                strokeWidth={2}
              />
              {refreshing
                ? en.restrictions.statusPanel.refreshingButton
                : en.restrictions.statusPanel.refreshButton}
            </Button>
          </div>
        </div>

        {/* Network filter health indicator if available */}
        {health && filterHealthChip && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
            <span>{en.restrictions.statusPanel.filterHealthLabel}:</span>
            <StatusChip
              label={filterHealthChip.label}
              tone={filterHealthChip.tone}
            />
            {statusData.scopeName && (
              <span className="font-mono text-ink-3">
                {statusData.scopeName}
                {statusData.networkSelector
                  ? ` · ${statusData.networkSelector}`
                  : ''}
              </span>
            )}
          </div>
        )}

        {health && health.status !== 'up' && (
          <Card className="px-4 py-3 text-sm" role="alert" variant="warning">
            <p className="font-semibold text-ink">
              {en.restrictions.statusPanel.filterHealthWarning}
            </p>
          </Card>
        )}

        {/* Primary status description */}
        {uiStatus === 'NOT_APPLIED' && (
          <p className="text-sm leading-relaxed text-ink-2">
            {en.restrictions.statusPanel.noProfileNote}
          </p>
        )}

        {uiStatus === 'DESIRED' && (
          <Card className="px-4 py-3 text-sm" variant="info">
            <p className="leading-relaxed text-ink">
              {en.restrictions.statusPanel.desiredNotAppliedNote}
            </p>
          </Card>
        )}

        {uiStatus === 'APPLYING' && (
          <Card className="px-4 py-3 text-sm" variant="info">
            <p className="leading-relaxed text-ink">
              {en.restrictions.statusPanel.applyingNote}
            </p>
          </Card>
        )}

        {uiStatus === 'VERIFIED' && (
          <Card className="px-4 py-3 text-sm" variant="success">
            <p className="leading-relaxed text-ink">
              {en.restrictions.statusPanel.verifiedNotePrefix}{' '}
              <strong className="font-semibold">{statusData.scopeName}</strong>
              {statusData.verification.checkedAt
                ? ` · ${en.restrictions.statusPanel.checkedAtPrefix} ${formatTime24(statusData.verification.checkedAt)}`
                : ''}
              .
            </p>
          </Card>
        )}

        {uiStatus === 'RESTORING' && (
          <Card className="px-4 py-3 text-sm" variant="info">
            <p className="leading-relaxed text-ink">
              {en.restrictions.statusPanel.restoringNote}
            </p>
          </Card>
        )}

        {uiStatus === 'RESTORED' && (
          <Card className="px-4 py-3 text-sm" variant="success">
            <p className="leading-relaxed text-ink">
              {en.restrictions.statusPanel.restoredNote}
              {statusData.verification.checkedAt
                ? ` ${en.restrictions.statusPanel.checkedAtPrefix} ${formatTime24(statusData.verification.checkedAt)}.`
                : ''}
            </p>
          </Card>
        )}

        {/* T16.94 · Failure warning explaining what failed and what is affected */}
        {isFailureState && (
          <Card
            className="px-4 py-3.5 text-sm"
            role="alert"
            variant={uiStatus === 'UNRESOLVED' ? 'alert' : 'warning'}
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-danger"
                strokeWidth={2}
              />
              <div className="flex flex-col gap-1">
                <strong className="font-semibold text-ink">
                  {uiStatus === 'DEGRADED'
                    ? en.restrictions.statusPanel.degradedTitle
                    : uiStatus === 'FAILED'
                      ? en.restrictions.statusPanel.failedTitle
                      : isUnresolvedApply
                        ? en.restrictions.statusPanel.unresolvedApplyTitle
                        : en.restrictions.statusPanel.unresolvedRestoreTitle}
                </strong>
                <p className="leading-relaxed text-ink-2">
                  {uiStatus === 'DEGRADED'
                    ? en.restrictions.statusPanel.degradedBody
                    : uiStatus === 'FAILED'
                      ? en.restrictions.statusPanel.failedBody
                      : isUnresolvedApply
                        ? en.restrictions.statusPanel.unresolvedApplyBody
                        : en.restrictions.statusPanel.unresolvedRestoreBody}
                </p>
                {statusData.latestOperation?.operationId && (
                  <p className="font-mono text-xs text-ink-3">
                    {en.restrictions.statusPanel.operationRefPrefix}{' '}
                    {statusData.latestOperation.operationId}
                  </p>
                )}
              </div>
            </div>
          </Card>
        )}

        {/* Verification check summary cards (UI10 + UI14) */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-[10px] bg-paper px-3.5 py-3">
            <p className="text-[15px] font-bold text-ink">{readBackLabel}</p>
            <p className="mt-0.5 text-xs text-ink-2">
              {en.restrictions.statusPanel.checkReadBackLabel}
            </p>
          </div>

          {isRestoreTrack ? (
            <div className="rounded-[10px] bg-paper px-3.5 py-3 sm:col-span-2">
              <p className="text-[15px] font-bold text-ink">
                {restoreBaselineLabel}
              </p>
              <p className="mt-0.5 text-xs text-ink-2">
                {en.restrictions.statusPanel.checkRestoreBaselineLabel}
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-[10px] bg-paper px-3.5 py-3">
                <p className="text-[15px] font-bold text-ink">
                  {formatProbeValue(statusData.verification.blockedDomainCheck)}
                </p>
                <p className="mt-0.5 text-xs text-ink-2">
                  {en.restrictions.statusPanel.checkBlockedLabel}
                  {statusData.verification.blockedDomainCheck?.domain && (
                    <span className="ml-1 font-mono text-ink-3">
                      ({statusData.verification.blockedDomainCheck.domain})
                    </span>
                  )}
                </p>
              </div>

              <div className="rounded-[10px] bg-paper px-3.5 py-3">
                <p className="text-[15px] font-bold text-ink">
                  {formatProbeValue(
                    statusData.verification.allowedExceptionCheck,
                  )}
                </p>
                <p className="mt-0.5 text-xs text-ink-2">
                  {en.restrictions.statusPanel.checkAllowedLabel}
                  {statusData.verification.allowedExceptionCheck?.domain && (
                    <span className="ml-1 font-mono text-ink-3">
                      ({statusData.verification.allowedExceptionCheck.domain})
                    </span>
                  )}
                </p>
              </div>
            </>
          )}
        </div>

        {actionError && (
          <Card className="px-4 py-3 text-sm" role="alert" variant="alert">
            <strong className="font-semibold text-ink">{actionError}</strong>
          </Card>
        )}

        {/* Action controls + BR06 safe retry note */}
        {(canApply || canReconcile || canRestore) && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {canApply && (
              <Button
                disabled={busyAction !== null}
                loading={busyAction === 'apply'}
                onClick={() => void handleApply()}
                variant="primary"
              >
                <ShieldCheck
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
                {busyAction === 'apply'
                  ? en.restrictions.statusPanel.applyingButton
                  : en.restrictions.statusPanel.applyButton}
              </Button>
            )}

            {canReconcile && (
              <Button
                disabled={busyAction !== null}
                loading={busyAction === 'reconcile'}
                onClick={() => void handleReconcile()}
                variant="secondary"
              >
                <RefreshCw
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
                {busyAction === 'reconcile'
                  ? en.restrictions.statusPanel.retryingCheckButton
                  : en.restrictions.statusPanel.retryCheckButton}
              </Button>
            )}

            {canRestore && (
              <Button
                disabled={busyAction !== null}
                loading={busyAction === 'restore'}
                onClick={() => void handleRestore()}
                variant={uiStatus === 'UNRESOLVED' ? 'danger' : 'secondary'}
              >
                <RotateCcw
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
                {busyAction === 'restore'
                  ? en.restrictions.statusPanel.restoringButton
                  : uiStatus === 'UNRESOLVED'
                    ? en.restrictions.statusPanel.retryRestoreButton
                    : en.restrictions.statusPanel.restoreButton}
              </Button>
            )}

            {(canReconcile || canRestore) && (
              <span className="text-xs text-ink-3">
                {en.restrictions.statusPanel.safeRetryHint}
              </span>
            )}
          </div>
        )}

        {showOperatorGuidance && (
          <p className="text-xs text-ink-2">
            {en.restrictions.statusPanel.operatorActionNote}
          </p>
        )}

        <p className="text-xs text-ink-3">
          {en.restrictions.statusPanel.classAndSharingSeparateNote}
        </p>
      </CardContent>
    </Card>
  );
}
