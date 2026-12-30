import type {
  AuditLogEntry,
  EnforcementHealthResponse,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { RefreshCw, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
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
  type StatusTone,
} from '@/shared/ui';
import {
  formatTime24,
  getPolicyUiStatusDisplay,
} from '../policy-status-helpers';
import {
  getEnforcementHealthApi,
  getScopePolicyStatusApi,
  listNetAuditLogsApi,
} from '../restrictions-api';
import { NET_SCOPE_STORAGE_KEY } from './net-apply-page';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function formatOperationRef(operationId: string): string {
  const compact = operationId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `OP-${compact.slice(0, 6) || 'REF'}`;
}

function formatAuditTimeWithSeconds(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatAuditAction(action: string): string {
  const cleaned = action
    .replace(/[._-]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return action;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function auditOutcomeTone(outcome: string): StatusTone {
  const upper = outcome.toUpperCase();
  if (
    upper.includes('SUCCESS') ||
    upper.includes('SUCCEEDED') ||
    upper.includes('VERIFIED')
  ) {
    return 'success';
  }
  if (
    upper.includes('FAIL') ||
    upper.includes('DENIED') ||
    upper.includes('ERROR') ||
    upper.includes('UNRESOLVED')
  ) {
    return 'danger';
  }
  if (upper.includes('DEGRADED') || upper.includes('PENDING')) {
    return 'warning';
  }
  return 'neutral';
}

function formatAuditOutcome(outcome: string): string {
  const cleaned = outcome
    .replace(/[._-]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return outcome;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function describeScopeRunning(scope: ScopePolicyStatusResponse): string {
  const copy = en.restrictions.netDashboard;
  const profileLabel = scope.desired
    ? `${scope.desired.policyProfileName} v${scope.desired.versionNumber}`
    : null;

  if (scope.uiStatus === 'UNRESOLVED' || scope.uiStatus === 'FAILED') {
    return profileLabel
      ? `${copy.runningUnknownPrefix} ${profileLabel} ${copy.runningUnknownSuffix}`
      : copy.runningBaseline;
  }
  if (
    scope.uiStatus === 'VERIFIED' ||
    scope.uiStatus === 'APPLYING' ||
    scope.uiStatus === 'DEGRADED' ||
    scope.uiStatus === 'RESTORING'
  ) {
    return profileLabel ?? copy.runningBaseline;
  }
  return copy.runningBaseline;
}

function healthChip(health: EnforcementHealthResponse | null): {
  label: string;
  tone: StatusTone;
} {
  if (!health || health.status === 'down' || !health.reachable) {
    return {
      label: en.restrictions.statusPanel.filterHealthDown,
      tone: 'danger',
    };
  }
  if (health.status === 'degraded') {
    return {
      label: en.restrictions.statusPanel.filterHealthDegraded,
      tone: 'warning',
    };
  }
  return {
    label: en.restrictions.statusPanel.filterHealthUp,
    tone: 'success',
  };
}

interface NetDashboardSnapshot {
  health: EnforcementHealthResponse | null;
  scopes: ScopePolicyStatusResponse[];
  recentOps: AuditLogEntry[];
}

/**
 * UI16 · Network administrator dashboard (`AdminEnforcement.dc.html`).
 * Reads live filter health, discovered scope statuses, and recent scoped audit
 * events without inventing data not present in the API.
 */
export function NetDashboardPage() {
  const copy = en.restrictions.netDashboard;
  const [snapshot, setSnapshot] = useState<NetDashboardSnapshot>({
    health: null,
    scopes: [],
    recentOps: [],
  });
  const [knownScopeIds, setKnownScopeIds] = useState<string[]>(() => {
    const stored = readStoredScopeId();
    return UUID_PATTERN.test(stored) ? [stored] : [];
  });
  const [scopeInput, setScopeInput] = useState('');
  const [scopeLookupError, setScopeLookupError] = useState<string | null>(null);
  const [lookingUpScope, setLookingUpScope] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchSnapshot = useCallback(
    async (explicitIds: readonly string[]): Promise<NetDashboardSnapshot> => {
      const [healthResult, auditResult] = await Promise.all([
        getEnforcementHealthApi(),
        listNetAuditLogsApi(25),
      ]);

      const entries =
        auditResult.status === 'ok' ? auditResult.data.entries : [];
      const scopeIds = new Set<string>(explicitIds);
      for (const entry of entries) {
        if (entry.scope?.id && UUID_PATTERN.test(entry.scope.id)) {
          scopeIds.add(entry.scope.id);
        }
      }

      const scopeResults = await Promise.all(
        Array.from(scopeIds).map((id) => getScopePolicyStatusApi(id)),
      );
      const scopes: ScopePolicyStatusResponse[] = [];
      for (const result of scopeResults) {
        if (result.status === 'ok') {
          scopes.push(result.data);
        }
      }

      const recentOps = entries
        .filter(
          (entry) =>
            entry.scope !== null ||
            entry.action.toUpperCase().includes('POLICY') ||
            entry.action.toUpperCase().includes('RESTORE') ||
            entry.action.toUpperCase().includes('SCOPE'),
        )
        .slice(0, 6);

      return {
        health: healthResult.status === 'ok' ? healthResult.health : null,
        scopes,
        recentOps,
      };
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void fetchSnapshot(knownScopeIds).then((next) => {
      if (cancelled) return;
      setSnapshot(next);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchSnapshot, knownScopeIds]);

  async function handleRunChecks() {
    setRefreshing(true);
    try {
      const next = await fetchSnapshot(knownScopeIds);
      setSnapshot(next);
    } finally {
      setRefreshing(false);
    }
  }

  async function handleInspectScope(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setScopeLookupError(null);
    const trimmed = scopeInput.trim();
    if (!UUID_PATTERN.test(trimmed)) {
      setScopeLookupError(copy.invalidScopeError);
      return;
    }

    setLookingUpScope(true);
    try {
      const result = await getScopePolicyStatusApi(trimmed);
      if (result.status !== 'ok') {
        setScopeLookupError(copy.scopeNotFoundError);
        return;
      }
      storeScopeId(trimmed);
      setKnownScopeIds((prev) =>
        prev.includes(trimmed) ? prev : [trimmed, ...prev],
      );
      setSnapshot((prev) => ({
        ...prev,
        scopes: [
          result.data,
          ...prev.scopes.filter((s) => s.scopeId !== result.data.scopeId),
        ],
      }));
      setScopeInput('');
    } finally {
      setLookingUpScope(false);
    }
  }

  const filterStatus = healthChip(snapshot.health);
  const scopesNeedingAttention = snapshot.scopes.filter(
    (scope) =>
      scope.statusFlags.unresolved ||
      scope.statusFlags.failed ||
      scope.statusFlags.degraded,
  );

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {copy.eyebrow}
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
            onClick={() => void handleRunChecks()}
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
            {refreshing ? copy.checkingButton : copy.runChecksButton}
          </Button>
          <Button asChild variant="hero">
            <Link to="/net/apply">
              <SlidersHorizontal
                aria-hidden="true"
                className="size-[18px]"
                strokeWidth={2}
              />
              {copy.applyProfileButton}
            </Link>
          </Button>
        </div>
      </header>

      {scopesNeedingAttention.map((scope) => (
        <Card key={scope.scopeId} role="alert" variant="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <StatusChip label={copy.recoveryChip} tone="danger" />
              <p className="text-sm leading-5 text-ink">
                {copy.recoveryPrefix}{' '}
                <strong className="font-semibold">{scope.scopeName}</strong>{' '}
                {copy.recoverySuffix}
                {scope.latestOperation?.operationId && (
                  <span className="ml-2 font-mono text-xs text-ink-2">
                    {en.restrictions.statusPanel.operationRefPrefix}{' '}
                    {formatOperationRef(scope.latestOperation.operationId)}
                  </span>
                )}
              </p>
            </div>
            <Button
              asChild
              onClick={() => storeScopeId(scope.scopeId)}
              size="sm"
              variant="primary"
            >
              <Link to="/net/apply">{copy.openApplyButton}</Link>
            </Button>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-ink">
              {copy.filterCardLabel}
            </span>
            <StatusChip label={filterStatus.label} tone={filterStatus.tone} />
            {snapshot.health?.version && (
              <span className="font-mono text-xs text-ink-3">
                {snapshot.health.adapterType} · {snapshot.health.version}
              </span>
            )}
          </div>
          {snapshot.health?.reachable && (
            <span className="text-xs text-ink-2">
              {snapshot.health.protectionEnabled
                ? copy.filterProtectionOn
                : copy.filterProtectionOff}
              {' · '}
              <span className="font-mono">
                {formatTime24(snapshot.health.checkedAt)}
              </span>
            </span>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>{copy.kitsSectionTitle}</CardTitle>
            <CardDescription>{copy.kitsSectionHint}</CardDescription>
          </div>

          <form
            className="flex flex-wrap items-end gap-3"
            noValidate
            onSubmit={(event) => void handleInspectScope(event)}
          >
            <div className="flex w-full max-w-md flex-col gap-1.5">
              <Label htmlFor="net-dashboard-scope-id">
                {copy.addScopeLabel}
              </Label>
              <Input
                aria-invalid={Boolean(scopeLookupError)}
                className="font-mono"
                id="net-dashboard-scope-id"
                onChange={(event) => {
                  setScopeInput(event.target.value);
                  setScopeLookupError(null);
                }}
                placeholder={copy.addScopePlaceholder}
                value={scopeInput}
              />
            </div>
            <Button loading={lookingUpScope} type="submit" variant="secondary">
              <ShieldCheck
                aria-hidden="true"
                className="size-[18px]"
                strokeWidth={2}
              />
              {copy.addScopeButton}
            </Button>
          </form>

          {scopeLookupError && (
            <p className="text-[13px] font-medium text-danger" role="alert">
              {scopeLookupError}
            </p>
          )}
        </CardHeader>

        <CardContent className="pt-4">
          {loading ? (
            <p className="py-4 text-sm text-ink-3">{en.common.loading}</p>
          ) : snapshot.scopes.length === 0 ? (
            <p className="py-4 text-sm text-ink-2">{copy.emptyScopes}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[660px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs font-semibold tracking-[0.04em] text-ink-3 uppercase">
                    <th className="py-2.5 pr-4">{copy.colKit}</th>
                    <th className="px-4 py-2.5">{copy.colRunning}</th>
                    <th className="px-4 py-2.5">{copy.colChecked}</th>
                    <th className="px-4 py-2.5">{copy.colStatus}</th>
                    <th className="py-2.5 pl-4 text-right">{copy.colAction}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand">
                  {snapshot.scopes.map((scope) => {
                    const statusDisplay = getPolicyUiStatusDisplay(
                      scope.uiStatus,
                    );
                    return (
                      <tr className="align-middle" key={scope.scopeId}>
                        <td className="py-3.5 pr-4">
                          <div className="font-semibold text-ink">
                            {scope.scopeName}
                          </div>
                          <div className="font-mono text-xs text-ink-3">
                            {scope.networkSelector}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-ink-2">
                          {describeScopeRunning(scope)}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-ink-3">
                          {scope.verification.checkedAt
                            ? formatTime24(scope.verification.checkedAt)
                            : copy.notCheckedYet}
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusChip
                            label={statusDisplay.label}
                            tone={statusDisplay.tone}
                          />
                        </td>
                        <td className="py-3.5 pl-4 text-right">
                          <Button
                            asChild
                            onClick={() => storeScopeId(scope.scopeId)}
                            size="sm"
                            variant="secondary"
                          >
                            <Link to="/net/apply">{copy.manageButton}</Link>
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{copy.verifiedCardTitle}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 pt-4">
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-5 text-ink-2">
              {copy.verifiedSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="text-xs text-ink-3">{copy.verifiedFootnote}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{copy.recentOpsTitle}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 pt-4">
            {loading ? (
              <p className="text-sm text-ink-3">{en.common.loading}</p>
            ) : snapshot.recentOps.length === 0 ? (
              <p className="text-sm text-ink-2">{copy.recentOpsEmpty}</p>
            ) : (
              <ul className="divide-y divide-sand">
                {snapshot.recentOps.map((entry) => (
                  <li
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                    key={entry.id}
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-ink-3">
                        {formatAuditTimeWithSeconds(entry.occurredAt)}
                      </span>
                      <span className="text-sm text-ink">
                        {entry.scope ? `${entry.scope.name} · ` : ''}
                        {formatAuditAction(entry.action)}
                      </span>
                    </div>
                    <StatusChip
                      label={formatAuditOutcome(entry.outcome)}
                      tone={auditOutcomeTone(entry.outcome)}
                    />
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-ink-3">{copy.recentOpsFootnote}</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
