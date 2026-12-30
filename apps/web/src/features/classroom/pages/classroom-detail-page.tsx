import type { ScopePolicyStatusResponse } from '@classroomcast/shared';
import {
  ArrowLeft,
  ClipboardCheck,
  Pencil,
  Presentation,
  RotateCcw,
  Shield,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import {
  formatTime24,
  getPolicyUiStatusDisplay,
} from '@/features/restrictions/policy-status-helpers';
import {
  getScopePolicyStatusApi,
  restoreScopePolicyApi,
} from '@/features/restrictions/restrictions-api';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import { useClassrooms } from '../classroom-context';
import { CancelClassroomDialog } from '../components/cancel-classroom-dialog';
import { EditClassroomDialog } from '../components/edit-classroom-dialog';
import { EndClassDialog } from '../components/end-class-dialog';
import { JoinCodePanel } from '../components/join-code-panel';
import {
  getClassStatusDisplay,
  getNetworkStatusDisplay,
  getSharingStatusDisplay,
} from '../status-helpers';

/**
 * UI05 · Join info & start (TeacherReady.dc.html) + UI14 Closure summary
 * (TeacherEnded.dc.html) — T13.28, T13.29, T13.30, T13.31, T13.32, T13.33, T13.34.
 */
export function ClassroomDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canOperateScope = Boolean(
    user?.roles.some((role) => role === 'SYS' || role === 'NET'),
  );
  const {
    profiles,
    getClassroomById,
    loadClassroomById,
    updateClassroom,
    cancelClassroom,
    rotateJoinCode,
    startClassroom,
    endClassroom,
  } = useClassrooms();

  const [editOpen, setEditOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [retryingEnd, setRetryingEnd] = useState(false);
  const [retryingRestore, setRetryingRestore] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [scopePolicyEntry, setScopePolicyEntry] = useState<{
    scopeId: string;
    data: ScopePolicyStatusResponse;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lookupDoneId, setLookupDoneId] = useState<string | null>(null);

  const classroom = id ? getClassroomById(id) : undefined;
  const fetchingDirect = Boolean(id && !classroom && lookupDoneId !== id);

  useEffect(() => {
    if (!id || classroom) return;
    let active = true;
    void loadClassroomById(id).finally(() => {
      if (active) setLookupDoneId(id);
    });
    return () => {
      active = false;
    };
  }, [id, classroom, loadClassroomById]);

  const scopeId = classroom?.scopeId;
  const classroomState = classroom?.classroomState;
  useEffect(() => {
    if (!scopeId) return;
    let active = true;
    void getScopePolicyStatusApi(scopeId).then((res) => {
      if (!active) return;
      if (res.status === 'ok') {
        setScopePolicyEntry({ scopeId, data: res.data });
      } else {
        setScopePolicyEntry((prev) =>
          prev?.scopeId === scopeId ? null : prev,
        );
      }
    });
    return () => {
      active = false;
    };
  }, [scopeId, classroomState]);

  const scopePolicyStatus =
    scopeId && scopePolicyEntry?.scopeId === scopeId
      ? scopePolicyEntry.data
      : null;

  if (fetchingDirect) {
    return (
      <div className="mx-auto max-w-5xl">
        <Card aria-busy="true">
          <CardContent className="flex flex-col gap-3">
            <div className="h-5 w-56 rounded bg-sand" />
            <div className="h-4 w-full rounded bg-sand" />
            <div className="h-4 w-4/5 rounded bg-sand" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!classroom) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card>
          <CardContent className="flex flex-col items-start gap-4">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.classroom.detail.notFoundTitle}
            </h1>
            <p className="text-[15px] text-ink-2">
              {en.classroom.detail.notFoundBody}
            </p>
            <Button asChild variant="primary">
              <Link to="/teacher">{en.classroom.backToMyClasses}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const classStatus = getClassStatusDisplay(
    classroom.classroomState,
    classroom.mediaClosureUnresolved,
  );
  const sharingStatus = getSharingStatusDisplay(classroom.sharingState);
  const networkStatus = scopePolicyStatus
    ? getPolicyUiStatusDisplay(scopePolicyStatus.uiStatus)
    : getNetworkStatusDisplay(classroom.networkState);

  const admittedCount = classroom.participants.filter(
    (p) => p.admissionState === 'ADMITTED',
  ).length;
  const waitingCount = classroom.participants.filter(
    (p) => p.admissionState === 'PENDING',
  ).length;
  const admissionLabel =
    classroom.admissionMode === 'MANUAL'
      ? en.classroom.admissionManualLabel
      : en.classroom.admissionAutoLabel;

  async function handleStartClass() {
    if (!classroom) return;
    setActionError(null);
    setStarting(true);
    const result = await startClassroom(classroom.id);
    setStarting(false);
    if (result.status === 'ok') return;
    if (result.status === 'not_implemented') {
      setActionError(en.classroom.actionNotAvailableNote);
    } else if (result.status === 'unauthorized') {
      setActionError(en.classroom.unauthorizedNote);
    } else if (result.status === 'not_found') {
      setActionError(result.message ?? en.classroom.detail.notFoundActionError);
    } else {
      setActionError(result.message ?? en.classroom.actionErrorNote);
    }
  }

  async function handleCancelConfirm() {
    if (!classroom) return;
    setActionError(null);
    const result = await cancelClassroom(classroom.id);
    if (result.status === 'ok') {
      void navigate('/teacher', { replace: true });
      return;
    }
    if (result.status === 'unauthorized') {
      setActionError(en.classroom.unauthorizedNote);
    } else if (result.status === 'not_found') {
      setActionError(result.message ?? en.classroom.detail.notFoundActionError);
    } else {
      setActionError(result.message ?? en.classroom.actionErrorNote);
    }
  }

  async function handleEndConfirm() {
    if (!classroom) return;
    setActionError(null);
    const result = await endClassroom(classroom.id);
    if (result.status === 'ok') return;
    if (result.status === 'not_implemented') {
      setActionError(en.classroom.actionNotAvailableNote);
    } else if (result.status === 'unauthorized') {
      setActionError(en.classroom.unauthorizedNote);
    } else if (result.status === 'not_found') {
      setActionError(result.message ?? en.classroom.detail.notFoundActionError);
    } else {
      setActionError(result.message ?? en.classroom.actionErrorNote);
    }
  }

  async function handleRetryEnd() {
    if (!classroom) return;
    setActionError(null);
    setRetryingEnd(true);
    const result = await endClassroom(classroom.id);
    setRetryingEnd(false);
    if (result.status === 'ok') return;
    if (result.status === 'not_implemented') {
      setActionError(en.classroom.actionNotAvailableNote);
    } else if (result.status === 'unauthorized') {
      setActionError(en.classroom.unauthorizedNote);
    } else if (result.status === 'not_found') {
      setActionError(result.message ?? en.classroom.detail.notFoundActionError);
    } else {
      setActionError(result.message ?? en.classroom.actionErrorNote);
    }
  }

  async function handleRotateCode() {
    if (!classroom) return;
    setActionError(null);
    const result = await rotateJoinCode(classroom.id);
    if (result.status === 'ok') return;
    if (result.status === 'unauthorized') {
      setActionError(en.classroom.unauthorizedNote);
    } else if (result.status === 'not_found') {
      setActionError(result.message ?? en.classroom.detail.notFoundActionError);
    } else {
      setActionError(result.message ?? en.classroom.actionErrorNote);
    }
  }

  async function handleRetryRestore() {
    if (!classroom) return;
    setRestoreError(null);
    setRetryingRestore(true);

    if (canOperateScope) {
      const result = await restoreScopePolicyApi(classroom.scopeId, {
        leaseId: scopePolicyStatus?.lease?.id,
      });
      setRetryingRestore(false);
      if (result.status === 'ok') {
        setScopePolicyEntry((prev) => ({
          scopeId: result.data.scopeId,
          data: {
            scopeId: result.data.scopeId,
            scopeName: prev?.data.scopeName ?? classroom.scopeName,
            adapterType: prev?.data.adapterType ?? 'ADGUARD_HOME',
            networkSelector: prev?.data.networkSelector ?? '',
            uiStatus: result.data.uiStatus,
            statusFlags: result.data.statusFlags,
            desired: result.data.desired,
            lease: result.data.lease,
            latestOperation: result.data.operation,
            verification: result.data.verification,
          },
        }));
        return;
      }
      setRestoreError(
        result.message ?? en.restrictions.statusPanel.actionFailedFallback,
      );
      return;
    }

    // Teacher-authorized restoration retry on ENDING/ENDED classroom (PR #81, T16.97).
    const endResult = await endClassroom(classroom.id);
    const refreshed = await getScopePolicyStatusApi(classroom.scopeId);
    setRetryingRestore(false);
    if (refreshed.status === 'ok') {
      setScopePolicyEntry({ scopeId: classroom.scopeId, data: refreshed.data });
    }
    if (endResult.status !== 'ok') {
      setRestoreError(
        endResult.message ?? en.restrictions.statusPanel.actionFailedFallback,
      );
    }
  }

  const isClosingOrEnded =
    classroom.classroomState === 'ENDING' ||
    classroom.classroomState === 'ENDED';

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Link
            className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-indigo no-underline hover:underline"
            to="/teacher"
          >
            <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
            {en.classroom.backToMyClasses}
          </Link>

          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {classroom.title}
          </h1>

          {classroom.description && (
            <p className="text-sm text-ink-2">{classroom.description}</p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <StatusChip label={classStatus.label} tone={classStatus.tone} />
            <StatusChip label={sharingStatus.label} tone={sharingStatus.tone} />
            <StatusChip label={networkStatus.label} tone={networkStatus.tone} />
            <span className="text-[13px] text-ink-2">
              {classroom.scopeName} · {classroom.capacity} seats ·{' '}
              {admissionLabel} ·{' '}
              {classroom.policyProfileName ?? en.classroom.noRestrictionsOption}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button asChild variant="secondary">
            <Link to={`/teacher/classes/${classroom.id}/attendance`}>
              <ClipboardCheck
                aria-hidden="true"
                className="size-4"
                strokeWidth={2}
              />
              {en.nav.attendance}
            </Link>
          </Button>

          {!isClosingOrEnded && (
            <>
              <Button onClick={() => setEditOpen(true)} variant="secondary">
                <Pencil aria-hidden="true" className="size-4" strokeWidth={2} />
                {en.classroom.detail.editButton}
              </Button>

              <Button asChild variant="secondary">
                <Link to={`/teacher/classes/${classroom.id}/projector`}>
                  <Presentation
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={2}
                  />
                  {en.classroom.detail.showProjectorButton}
                </Link>
              </Button>
            </>
          )}

          {classroom.classroomState === 'CREATED' && (
            <>
              <Button onClick={() => setCancelOpen(true)} variant="danger">
                {en.classroom.detail.cancelClassButton}
              </Button>
              <Button
                loading={starting}
                onClick={handleStartClass}
                variant="hero"
              >
                {starting
                  ? en.classroom.detail.startingClassButton
                  : en.classroom.detail.startClassButton}
              </Button>
            </>
          )}

          {classroom.classroomState === 'OPEN' && (
            <>
              <Button onClick={() => setEndOpen(true)} variant="danger">
                {en.classroom.detail.endClassButton}
              </Button>
              <Button asChild variant="hero">
                <Link to={`/teacher/classes/${classroom.id}/live`}>
                  {en.classroom.detail.goToLiveButton}
                </Link>
              </Button>
            </>
          )}

          {classroom.classroomState === 'ENDING' && (
            <Button
              loading={retryingEnd}
              onClick={() => void handleRetryEnd()}
              variant="dangerSolid"
            >
              {retryingEnd
                ? en.classroom.detail.retryingEndButton
                : en.classroom.detail.retryEndButton}
            </Button>
          )}
        </div>
      </header>

      {actionError && (
        <Card className="px-4 py-3 text-sm" role="alert" variant="alert">
          <strong className="font-semibold text-ink">{actionError}</strong>
        </Card>
      )}

      {isClosingOrEnded ? (
        /* UI14 · TeacherEnded — separate Class closure & Network restore tracks (BR11) */
        <div className="flex flex-col gap-4">
          <p className="max-w-2xl text-sm text-ink-2">
            {en.classroom.detail.closureSubtitle}
          </p>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <Card
              aria-live="polite"
              variant={
                classroom.classroomState === 'ENDING' &&
                classroom.mediaClosureUnresolved
                  ? 'alert'
                  : 'default'
              }
            >
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {en.classroom.detail.closureTrackClass}
                  </h2>
                  <StatusChip
                    label={classStatus.label}
                    tone={classStatus.tone}
                  />
                </div>
                {classroom.classroomState === 'ENDED' ? (
                  <div className="rounded-[10px] bg-paper p-3.5 text-sm">
                    <p className="font-semibold text-ink">
                      {en.classroom.detail.closureAccessStopped}
                    </p>
                    <p className="mt-1 text-[13px] text-ink-2">
                      {en.classroom.detail.closureAccessNote}
                    </p>
                  </div>
                ) : classroom.mediaClosureUnresolved ? (
                  <div className="rounded-[10px] bg-surface p-3.5 text-sm">
                    <p className="font-semibold text-danger">
                      {en.classroom.detail.closureUnresolvedTitle}
                    </p>
                    <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
                      {en.classroom.detail.closureUnresolvedNote}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-[10px] bg-info-soft p-3.5 text-sm">
                    <p className="font-semibold text-ink">
                      {en.classroom.detail.closurePendingTitle}
                    </p>
                    <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
                      {en.classroom.detail.closurePendingNote}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card
              aria-live="polite"
              variant={
                scopePolicyStatus?.uiStatus === 'UNRESOLVED' ||
                classroom.networkState === 'RESTORE_FAILED'
                  ? 'alert'
                  : scopePolicyStatus?.uiStatus === 'DEGRADED' ||
                      scopePolicyStatus?.uiStatus === 'FAILED'
                    ? 'warning'
                    : 'default'
              }
            >
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {en.classroom.detail.closureTrackNetwork}
                  </h2>
                  <StatusChip
                    label={networkStatus.label}
                    tone={networkStatus.tone}
                  />
                </div>
                {(() => {
                  const liveStatus = scopePolicyStatus?.uiStatus ?? null;
                  const isRestored =
                    liveStatus === 'RESTORED' ||
                    (!liveStatus && classroom.networkState === 'RESTORED');
                  const isRestoring =
                    liveStatus === 'RESTORING' ||
                    (!liveStatus && classroom.networkState === 'RESTORING');
                  const isFailedOrUnresolved =
                    liveStatus === 'UNRESOLVED' ||
                    liveStatus === 'FAILED' ||
                    liveStatus === 'DEGRADED' ||
                    (!liveStatus &&
                      (classroom.networkState === 'RESTORE_FAILED' ||
                        classroom.networkState === 'CHECK_FAILED'));
                  const isVerifiedStillActive =
                    liveStatus === 'VERIFIED' ||
                    (!liveStatus && classroom.networkState === 'VERIFIED');
                  const isExplicitlyNone =
                    liveStatus === 'NOT_APPLIED' ||
                    (!liveStatus &&
                      classroom.networkState === 'NO_RESTRICTIONS' &&
                      !classroom.policyProfileId);

                  return (
                    <>
                      <div className="rounded-[10px] bg-paper p-3.5 text-sm text-ink-2">
                        {isRestored
                          ? en.classroom.detail.closureNetworkRestored
                          : isRestoring
                            ? en.restrictions.statusPanel.closureRestoringNote
                            : isFailedOrUnresolved
                              ? en.restrictions.statusPanel
                                  .closureRestoreFailedNote
                              : isVerifiedStillActive
                                ? en.restrictions.statusPanel.closureUnknownNote
                                : isExplicitlyNone
                                  ? en.classroom.detail.closureNetworkNone
                                  : classroom.policyProfileId
                                    ? en.restrictions.statusPanel
                                        .closureUnknownNote
                                    : en.classroom.detail.closureNetworkNone}
                      </div>

                      {scopePolicyStatus &&
                        (isRestored || isFailedOrUnresolved || isRestoring) && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div className="rounded-lg bg-paper px-3 py-2 text-xs">
                              <p className="font-semibold text-ink">
                                {scopePolicyStatus.verification.readBack
                                  ? scopePolicyStatus.verification.readBack
                                      .passed
                                    ? en.restrictions.statusPanel
                                        .checkReadBackMatch
                                    : en.restrictions.statusPanel
                                        .checkReadBackMismatch
                                  : en.restrictions.statusPanel.checkNotRun}
                              </p>
                              <p className="text-ink-3">
                                {en.restrictions.statusPanel.checkReadBackLabel}
                              </p>
                            </div>
                            <div className="rounded-lg bg-paper px-3 py-2 text-xs">
                              <p className="font-semibold text-ink">
                                {scopePolicyStatus.verification
                                  .restoreBaselineMatched === true
                                  ? en.restrictions.statusPanel
                                      .checkRestoreBaselineMatched
                                  : scopePolicyStatus.verification
                                        .restoreBaselineMatched === false
                                    ? en.restrictions.statusPanel
                                        .checkRestoreBaselineUnconfirmed
                                    : en.restrictions.statusPanel.checkNotRun}
                              </p>
                              <p className="text-ink-3">
                                {
                                  en.restrictions.statusPanel
                                    .checkRestoreBaselineLabel
                                }
                                {scopePolicyStatus.verification.checkedAt
                                  ? ` · ${formatTime24(scopePolicyStatus.verification.checkedAt)}`
                                  : ''}
                              </p>
                            </div>
                          </div>
                        )}

                      {restoreError && (
                        <p
                          className="text-xs font-semibold text-danger"
                          role="alert"
                        >
                          {restoreError}
                        </p>
                      )}

                      {(isFailedOrUnresolved || isVerifiedStillActive) && (
                        <div className="flex flex-wrap items-center gap-2.5 pt-1">
                          <Button
                            loading={retryingRestore}
                            onClick={() => void handleRetryRestore()}
                            size="sm"
                            variant={
                              isFailedOrUnresolved ? 'danger' : 'secondary'
                            }
                          >
                            <RotateCcw
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={2}
                            />
                            {retryingRestore
                              ? en.restrictions.statusPanel.restoringButton
                              : en.restrictions.statusPanel.retryRestoreButton}
                          </Button>
                          <Button asChild size="sm" variant="secondary">
                            <Link
                              to={`/teacher/restrictions?classId=${classroom.id}`}
                            >
                              <Shield
                                aria-hidden="true"
                                className="size-3.5"
                                strokeWidth={2}
                              />
                              {
                                en.restrictions.statusPanel
                                  .openRestrictionsButton
                              }
                            </Link>
                          </Button>
                          <span className="text-xs text-ink-3">
                            {en.restrictions.statusPanel.safeRetryHint}
                          </span>
                        </div>
                      )}
                    </>
                  );
                })()}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <JoinCodePanel
            classroom={classroom}
            onRotateCode={() => void handleRotateCode()}
          />

          <aside aria-label={en.classroom.detail.joiningAsideEyebrow}>
            <Card>
              <CardContent className="flex flex-col gap-3">
                <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                  {en.classroom.detail.joiningAsideEyebrow}
                </p>

                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-ink-2">
                    {en.classroom.detail.waitingRowLabel}
                  </span>
                  <strong className="font-semibold text-ink">
                    {waitingCount}
                  </strong>
                </div>

                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-ink-2">
                    {en.classroom.detail.inClassRowLabel}
                  </span>
                  <strong className="font-semibold text-ink">
                    {admittedCount} / {classroom.capacity}
                  </strong>
                </div>

                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-ink-2">
                    {en.classroom.detail.screenRowLabel}
                  </span>
                  <StatusChip
                    label={sharingStatus.label}
                    tone={sharingStatus.tone}
                  />
                </div>

                <p className="rounded-lg bg-sand p-3 text-[13px] leading-[19px] text-ink-2">
                  {en.classroom.detail.startExplainNote}
                </p>
              </CardContent>
            </Card>
          </aside>
        </div>
      )}

      <EditClassroomDialog
        classroom={classroom}
        key={`${classroom.id}-${classroom.title}-${classroom.capacity}-${classroom.admissionMode}-${classroom.policyProfileId ?? 'none'}`}
        onOpenChange={setEditOpen}
        onSave={async (patch) => {
          const result = await updateClassroom(classroom.id, patch);
          if (result.status === 'ok') {
            setActionError(null);
            return null;
          }
          if (result.status === 'not_implemented') {
            return en.classroom.actionNotAvailableNote;
          }
          if (result.status === 'not_found') {
            return result.message ?? en.classroom.detail.notFoundActionError;
          }
          if (result.status === 'unauthorized') {
            return en.classroom.unauthorizedNote;
          }
          return result.message ?? en.classroom.actionErrorNote;
        }}
        open={editOpen}
        profiles={profiles}
      />

      <CancelClassroomDialog
        classroomTitle={classroom.title}
        onConfirm={handleCancelConfirm}
        onOpenChange={setCancelOpen}
        open={cancelOpen}
      />

      <EndClassDialog
        onConfirm={handleEndConfirm}
        onOpenChange={setEndOpen}
        open={endOpen}
      />
    </div>
  );
}
