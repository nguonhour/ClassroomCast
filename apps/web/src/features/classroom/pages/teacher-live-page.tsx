import type {
  ClassroomParticipantRecord,
  ClassroomSharingState,
  ScopePolicyStatusResponse,
} from '@classroomcast/shared';
import { ArrowLeft, Presentation, Shield } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { getPolicyUiStatusDisplay } from '@/features/restrictions/policy-status-helpers';
import { getScopePolicyStatusApi } from '@/features/restrictions/restrictions-api';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import { useClassrooms } from '../classroom-context';
import { BlockParticipantDialog } from '../components/block-participant-dialog';
import { EndClassDialog } from '../components/end-class-dialog';
import { RemoveParticipantDialog } from '../components/remove-participant-dialog';
import { ScreenCapturePreview } from '../components/screen-capture-preview';
import { WaitingRoomPanel } from '../components/waiting-room-panel';
import {
  formatTime24,
  getClassStatusDisplay,
  getNetworkStatusDisplay,
  getParticipantStatusDisplay,
  getSharingStatusDisplay,
} from '../status-helpers';

/**
 * UI06 · Live classroom (TeacherLive.dc.html) — T13.63–T13.65, T13.72, T13.80, T13.87.
 * Keeps Class, Sharing, and Network states strictly separate (BR05, SKILL.md §4).
 * Roster/attendance widgets remain excluded until CR-01 is approved.
 */
export function TeacherLivePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const {
    getClassroomById,
    loadClassroomById,
    setSharingState,
    decideParticipant,
    performParticipantAction,
    endClassroom,
  } = useClassrooms();

  const [participantDialog, setParticipantDialog] = useState<{
    kind: 'remove' | 'block';
    participant: ClassroomParticipantRecord;
  } | null>(null);
  const [participantBusyId, setParticipantBusyId] = useState<string | null>(
    null,
  );
  const [participantStatusMessage, setParticipantStatusMessage] = useState<
    string | null
  >(null);

  const [localShare, setLocalShare] = useState<{
    id: string;
    state: ClassroomSharingState;
  }>();
  const handleSharing = useCallback(
    (state: ClassroomSharingState) => {
      if (!id) return;
      setLocalShare({ id, state });
      setSharingState(id, state);
    },
    [id, setSharingState],
  );

  const [endOpen, setEndOpen] = useState(false);
  const [retryingEnd, setRetryingEnd] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lookupDoneId, setLookupDoneId] = useState<string | null>(null);
  const [scopePolicyEntry, setScopePolicyEntry] = useState<{
    scopeId: string;
    data: ScopePolicyStatusResponse;
  } | null>(null);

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
  }, [scopeId]);

  const scopePolicyStatus =
    scopeId && scopePolicyEntry?.scopeId === scopeId
      ? scopePolicyEntry.data
      : null;

  const handleRefreshWaiting = useCallback(async () => {
    if (!id) return;
    await loadClassroomById(id);
  }, [id, loadClassroomById]);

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
  const sharingState =
    classroom.classroomState === 'OPEN' && localShare?.id === classroom.id
      ? localShare.state
      : classroom.sharingState;
  const sharingStatus = getSharingStatusDisplay(sharingState);
  const networkStatus = scopePolicyStatus
    ? getPolicyUiStatusDisplay(scopePolicyStatus.uiStatus)
    : getNetworkStatusDisplay(classroom.networkState);
  const policyDegraded =
    scopePolicyStatus?.uiStatus === 'DEGRADED' ||
    scopePolicyStatus?.uiStatus === 'FAILED' ||
    classroom.networkState === 'CHECK_FAILED';
  const policyUnresolved =
    scopePolicyStatus?.uiStatus === 'UNRESOLVED' ||
    classroom.networkState === 'RESTORE_FAILED';

  const admitted = classroom.participants
    .filter((p) => p.admissionState === 'ADMITTED')
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

  async function handleEndConfirm() {
    if (!classroom) return;
    setActionError(null);
    const result = await endClassroom(classroom.id);
    if (result.status === 'ok') {
      void navigate(`/teacher/classes/${classroom.id}`, { replace: true });
      return;
    }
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
    if (result.status === 'ok') {
      void navigate(`/teacher/classes/${classroom.id}`, { replace: true });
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

  async function handleConfirmParticipantRemoval() {
    if (!classroom || !participantDialog) return;
    const { kind, participant } = participantDialog;
    const action = kind === 'block' ? 'BLOCK' : 'REMOVE';
    const displayName =
      participant.displayName?.trim() ||
      en.classroom.participants.unnamedStudent;

    setActionError(null);
    setParticipantStatusMessage(null);
    setParticipantBusyId(participant.id);
    const result = await performParticipantAction(
      classroom.id,
      participant.id,
      action,
    );
    setParticipantBusyId(null);
    setParticipantDialog(null);

    if (result.status === 'ok') {
      const res = result.response;
      if (res.admissionState === 'REMOVED') {
        const suffix =
          res.mediaAccess === 'ENDED'
            ? en.classroom.participants.removedEndedSuffix
            : res.mediaAccess === 'UNRESOLVED'
              ? en.classroom.participants.removedUnresolvedSuffix
              : en.classroom.participants.removedNoneSuffix;
        setParticipantStatusMessage(`${displayName} ${suffix}`);
      } else if (res.admissionState === 'BLOCKED') {
        const suffix =
          res.mediaAccess === 'ENDED'
            ? en.classroom.participants.blockedEndedSuffix
            : res.mediaAccess === 'UNRESOLVED'
              ? en.classroom.participants.blockedUnresolvedSuffix
              : en.classroom.participants.blockedNoneSuffix;
        setParticipantStatusMessage(`${displayName} ${suffix}`);
      }
      return;
    }

    if (result.status === 'conflict') {
      const messages: Partial<Record<string, string>> =
        en.classroom.live.conflictMessages;
      setActionError(
        messages[result.code] ?? en.classroom.live.conflictMessages.GENERIC,
      );
      if (result.code === 'NOT_ALLOWED') {
        void loadClassroomById(classroom.id);
      }
      return;
    }

    if (result.status === 'unauthorized') {
      setActionError(en.classroom.unauthorizedNote);
    } else if (result.status === 'forbidden') {
      setActionError(en.classroom.live.conflictMessages.ACCESS_DENIED);
    } else if (result.status === 'not_found') {
      setActionError(en.classroom.live.conflictMessages.NOT_FOUND);
    } else {
      setActionError(en.classroom.actionErrorNote);
    }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Link
            className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-indigo no-underline hover:underline"
            to={`/teacher/classes/${classroom.id}`}
          >
            <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
            {en.classroom.live.backToDetails}
          </Link>

          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {classroom.scopeName || en.classroom.live.eyebrowFallback}
            {classroom.openedAt
              ? ` · started ${formatTime24(classroom.openedAt)}`
              : ''}
          </p>

          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {classroom.title}
          </h1>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <StatusChip label={classStatus.label} tone={classStatus.tone} />
            <StatusChip label={sharingStatus.label} tone={sharingStatus.tone} />
            <StatusChip label={networkStatus.label} tone={networkStatus.tone} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {classroom.classroomState === 'ENDED' ? (
            <Button asChild variant="secondary">
              <Link to={`/teacher/classes/${classroom.id}`}>
                {en.classroom.dashboard.seeSummaryButton}
              </Link>
            </Button>
          ) : classroom.classroomState === 'ENDING' ? (
            <>
              <Button asChild variant="secondary">
                <Link to={`/teacher/classes/${classroom.id}`}>
                  {en.classroom.live.seeClosureStatusButton}
                </Link>
              </Button>
              <Button
                loading={retryingEnd}
                onClick={() => void handleRetryEnd()}
                variant="dangerSolid"
              >
                {retryingEnd
                  ? en.classroom.detail.retryingEndButton
                  : en.classroom.detail.retryEndButton}
              </Button>
            </>
          ) : (
            <Button onClick={() => setEndOpen(true)} variant="danger">
              {en.classroom.detail.endClassButton}
            </Button>
          )}
        </div>
      </header>

      {classroom.classroomState === 'ENDING' && (
        <Card className="px-4 py-3 text-sm" role="alert" variant="alert">
          <strong className="font-semibold text-ink">
            {en.classroom.live.closingAlertTitle}
          </strong>{' '}
          <span className="text-ink-2">
            {en.classroom.live.closingAlertBody}
          </span>
        </Card>
      )}

      {actionError && (
        <Card className="px-4 py-3 text-sm" role="alert" variant="alert">
          <strong className="font-semibold text-ink">{actionError}</strong>
        </Card>
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-5">
          {classroom.classroomState === 'OPEN' && (
            <ScreenCapturePreview
              key={classroom.id}
              classroomId={classroom.id}
              hasHeroCta
              onSharingStateChange={handleSharing}
            />
          )}

          <WaitingRoomPanel
            classroomState={classroom.classroomState}
            onDecide={(participantId, action) =>
              decideParticipant(classroom.id, participantId, action)
            }
            onRefresh={handleRefreshWaiting}
            participants={classroom.participants}
          />

          <Card aria-labelledby="admitted-students-heading">
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  className="text-[17px] leading-6 font-semibold text-ink"
                  id="admitted-students-heading"
                >
                  {en.classroom.live.admittedHeading} · {admitted.length} of{' '}
                  {classroom.capacity}
                </h2>
                <Button asChild size="sm" variant="secondary">
                  <Link to={`/teacher/classes/${classroom.id}/participants`}>
                    {en.classroom.participants.manageButton}
                  </Link>
                </Button>
              </div>

              {participantStatusMessage && (
                <div
                  aria-live="polite"
                  className="rounded-lg border border-info/30 bg-info-soft px-3 py-2 text-sm text-ink"
                  role="status"
                >
                  {participantStatusMessage}
                </div>
              )}

              {admitted.length === 0 ? (
                <p className="text-sm text-ink-3">
                  {en.classroom.live.admittedEmpty}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-line bg-paper text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                        <th className="px-3 py-2.5" scope="col">
                          {en.classroom.live.tableStudent}
                        </th>
                        <th className="px-3 py-2.5" scope="col">
                          {en.classroom.live.tableAsked}
                        </th>
                        <th className="px-3 py-2.5" scope="col">
                          {en.classroom.live.tableStatus}
                        </th>
                        {classroom.classroomState === 'OPEN' && (
                          <th className="px-3 py-2.5" scope="col">
                            {en.classroom.participants.colActions}
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {admitted.map((student) => {
                        const statusChip = getParticipantStatusDisplay(
                          student.admissionState,
                          student.connectionState,
                          sharingState,
                        );
                        const isBusy = participantBusyId === student.id;
                        return (
                          <tr
                            className="border-b border-sand last:border-b-0"
                            key={student.id}
                          >
                            <td className="px-3 py-2.5 font-semibold text-ink">
                              {student.displayName}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[13px] text-ink-2">
                              {formatTime24(student.requestedAt)}
                            </td>
                            <td className="px-3 py-2.5">
                              <StatusChip
                                label={statusChip.label}
                                tone={statusChip.tone}
                              />
                            </td>
                            {classroom.classroomState === 'OPEN' && (
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Button
                                    disabled={isBusy}
                                    onClick={() =>
                                      setParticipantDialog({
                                        kind: 'remove',
                                        participant: student,
                                      })
                                    }
                                    size="sm"
                                    variant="ghost"
                                  >
                                    {en.classroom.participants.removeButton}
                                  </Button>
                                  <Button
                                    disabled={isBusy}
                                    onClick={() =>
                                      setParticipantDialog({
                                        kind: 'block',
                                        participant: student,
                                      })
                                    }
                                    size="sm"
                                    variant="ghost"
                                  >
                                    {en.classroom.participants.blockButton}
                                  </Button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <aside
          aria-label={en.classroom.detail.joiningAsideEyebrow}
          className="flex flex-col gap-4"
        >
          <Card
            aria-labelledby="live-restrictions-heading"
            variant={
              policyUnresolved
                ? 'alert'
                : policyDegraded
                  ? 'warning'
                  : 'default'
            }
          >
            <CardContent className="flex flex-col gap-2.5">
              <h2
                className="text-base font-semibold text-ink"
                id="live-restrictions-heading"
              >
                {en.classroom.live.restrictionsHeading}
              </h2>
              <div className="self-start">
                <StatusChip
                  label={networkStatus.label}
                  tone={networkStatus.tone}
                />
              </div>
              <p className="text-sm font-medium text-ink">
                {scopePolicyStatus?.desired
                  ? `${scopePolicyStatus.desired.policyProfileName} v${scopePolicyStatus.desired.versionNumber}`
                  : (classroom.policyProfileName ??
                    en.classroom.noRestrictionsOption)}
              </p>
              {policyUnresolved ? (
                <p
                  className="text-xs leading-relaxed font-semibold text-danger"
                  role="alert"
                >
                  {en.restrictions.statusPanel.liveCardUnresolvedWarning}
                </p>
              ) : policyDegraded ? (
                <p
                  className="text-xs leading-relaxed font-semibold text-warning"
                  role="alert"
                >
                  {en.restrictions.statusPanel.liveCardDegradedWarning}
                </p>
              ) : (
                <p className="text-xs leading-relaxed text-ink-3">
                  {classroom.policyProfileName
                    ? en.classroom.live.restrictionsActiveNote
                    : en.classroom.live.restrictionsNoneNote}
                </p>
              )}
              <div className="pt-1">
                <Button asChild size="sm" variant="secondary">
                  <Link to={`/teacher/restrictions?classId=${classroom.id}`}>
                    <Shield
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                    {en.restrictions.statusPanel.liveCardLink}
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card aria-labelledby="live-joining-heading">
            <CardContent className="flex flex-col gap-2.5">
              <h2
                className="text-base font-semibold text-ink"
                id="live-joining-heading"
              >
                {en.classroom.live.joiningCardHeading}
              </h2>
              <p className="font-mono text-2xl font-bold tracking-[0.06em] text-ink">
                {classroom.joinCode || en.classroom.dashboard.joinCodeHidden}
              </p>
              <p className="font-mono text-xs text-ink-2">
                Wi-Fi {classroom.wifiSsid || classroom.scopeName}
              </p>
              <p className="text-[13px] text-ink-2">
                {classroom.admissionMode === 'MANUAL'
                  ? en.classroom.admissionManualLabel
                  : en.classroom.admissionAutoLabel}{' '}
                · {admitted.length} of {classroom.capacity} seats
              </p>
              <div className="pt-1">
                <Button asChild size="sm" variant="secondary">
                  <Link to={`/teacher/classes/${classroom.id}/projector`}>
                    <Presentation
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                    {en.classroom.live.openProjectorButton}
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      <EndClassDialog
        onConfirm={handleEndConfirm}
        onOpenChange={setEndOpen}
        open={endOpen}
      />

      <RemoveParticipantDialog
        admissionMode={classroom.admissionMode}
        onConfirm={handleConfirmParticipantRemoval}
        onOpenChange={(open) => {
          if (!open) setParticipantDialog(null);
        }}
        open={participantDialog?.kind === 'remove'}
        participantName={participantDialog?.participant.displayName ?? null}
        submitting={
          participantDialog?.kind === 'remove' &&
          participantBusyId === participantDialog.participant.id
        }
      />

      <BlockParticipantDialog
        onConfirm={handleConfirmParticipantRemoval}
        onOpenChange={(open) => {
          if (!open) setParticipantDialog(null);
        }}
        open={participantDialog?.kind === 'block'}
        participantName={participantDialog?.participant.displayName ?? null}
        submitting={
          participantDialog?.kind === 'block' &&
          participantBusyId === participantDialog.participant.id
        }
      />
    </div>
  );
}
