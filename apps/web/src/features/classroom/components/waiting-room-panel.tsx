import type {
  ClassroomParticipantRecord,
  ClassroomState,
  ParticipantAction,
} from '@classroomcast/shared';
import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import type { ParticipantDecisionResult } from '../classroom-api';
import { formatTime24 } from '../status-helpers';

export interface WaitingRoomPanelProps {
  classroomState: ClassroomState;
  participants: readonly ClassroomParticipantRecord[];
  onDecide: (
    participantId: string,
    action: ParticipantAction,
  ) => Promise<ParticipantDecisionResult>;
  onRefresh?: () => Promise<void>;
  /** Set to 0 to disable automatic background polling. */
  autoPollMs?: number;
}

/**
 * Teacher waiting-room approval panel — T13.63, T13.64, T13.65, T13.72.
 * Wired to live POST /api/sessions/:id/participants/:pid/actions (APPROVE / REJECT)
 * with explicit handling for every 409 conflict code from ParticipantActionController.
 */
export function WaitingRoomPanel({
  classroomState,
  participants,
  onDecide,
  onRefresh,
  autoPollMs = 5000,
}: WaitingRoomPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const refreshInFlightRef = useRef(false);

  const waiting = participants
    .filter((p) => p.admissionState === 'PENDING')
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

  // Fallback polling when Socket.IO events are delayed or unavailable (T13.72).
  useEffect(() => {
    if (!onRefresh || classroomState !== 'OPEN' || autoPollMs <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      if (refreshInFlightRef.current) return;
      refreshInFlightRef.current = true;
      void onRefresh().finally(() => {
        refreshInFlightRef.current = false;
      });
    }, autoPollMs);
    return () => window.clearInterval(timer);
  }, [classroomState, onRefresh, autoPollMs]);

  async function handleRefresh() {
    if (!onRefresh) return;
    setRefreshing(true);
    refreshInFlightRef.current = true;
    try {
      await onRefresh();
    } finally {
      refreshInFlightRef.current = false;
      setRefreshing(false);
    }
  }

  async function handleAction(
    participant: ClassroomParticipantRecord,
    action: ParticipantAction,
  ) {
    setBusyKey(`${participant.id}:${action}`);
    setErrorMessage(null);
    setStatusMessage(null);

    const result = await onDecide(participant.id, action);
    setBusyKey(null);

    if (result.status === 'ok') {
      setStatusMessage(
        action === 'APPROVE'
          ? `${participant.displayName} ${en.classroom.live.admittedToastSuffix}`
          : `${participant.displayName} ${en.classroom.live.rejectedToastSuffix}`,
      );
      return;
    }

    if (result.status === 'conflict') {
      const messages: Partial<Record<string, string>> =
        en.classroom.live.conflictMessages;
      const copy =
        messages[result.code] ?? en.classroom.live.conflictMessages.GENERIC;
      setErrorMessage(copy);
      if (result.code === 'NOT_PENDING') {
        void onRefresh?.();
      }
      return;
    }

    if (result.status === 'unauthorized') {
      setErrorMessage(en.classroom.unauthorizedNote);
      return;
    }
    if (result.status === 'forbidden') {
      setErrorMessage(en.classroom.live.conflictMessages.ACCESS_DENIED);
      return;
    }
    if (result.status === 'not_found') {
      setErrorMessage(en.classroom.live.conflictMessages.NOT_FOUND);
      return;
    }
    setErrorMessage(en.classroom.live.conflictMessages.GENERIC);
  }

  return (
    <Card aria-labelledby="waiting-room-heading">
      <CardContent className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className="text-[17px] leading-6 font-semibold text-ink"
              id="waiting-room-heading"
            >
              {en.classroom.live.waitingHeading}
            </h2>
            <StatusChip
              label={`${waiting.length} ${en.classroom.live.waitingCountSuffix}`}
              tone={waiting.length > 0 ? 'warning' : 'neutral'}
            />
          </div>

          {onRefresh && (
            <Button
              loading={refreshing}
              onClick={() => void handleRefresh()}
              size="sm"
              variant="secondary"
            >
              {!refreshing && (
                <RefreshCw
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
              )}
              {refreshing
                ? en.classroom.live.refreshingWaitingButton
                : en.classroom.live.refreshWaitingButton}
            </Button>
          )}
        </div>

        {statusMessage && (
          <div
            aria-live="polite"
            className="rounded-lg border border-info/30 bg-info-soft px-3.5 py-2.5 text-sm text-ink"
            role="status"
          >
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div
            className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-ink"
            role="alert"
          >
            {errorMessage}
          </div>
        )}

        {waiting.length === 0 ? (
          <p className="text-sm text-ink-3">{en.classroom.live.waitingEmpty}</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {waiting.map((participant) => {
              const rowBusy =
                busyKey === `${participant.id}:APPROVE` ||
                busyKey === `${participant.id}:REJECT`;

              return (
                <li
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-paper px-3.5 py-3"
                  key={participant.id}
                >
                  <div className="flex min-w-[180px] flex-1 flex-col gap-0.5">
                    <strong className="text-[15px] font-semibold text-ink">
                      {participant.displayName}
                    </strong>
                    <span className="text-xs text-ink-3">
                      {en.classroom.live.waitingAskedPrefix}{' '}
                      <span className="font-mono text-ink-2">
                        {formatTime24(participant.requestedAt)}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      aria-label={`${en.classroom.live.admitButton} ${participant.displayName}`}
                      disabled={rowBusy}
                      loading={busyKey === `${participant.id}:APPROVE`}
                      onClick={() => void handleAction(participant, 'APPROVE')}
                      size="sm"
                      variant="primary"
                    >
                      {en.classroom.live.admitButton}
                    </Button>
                    <Button
                      aria-label={`${en.classroom.live.rejectButton} ${participant.displayName}`}
                      disabled={rowBusy}
                      loading={busyKey === `${participant.id}:REJECT`}
                      onClick={() => void handleAction(participant, 'REJECT')}
                      size="sm"
                      variant="secondary"
                    >
                      {en.classroom.live.rejectButton}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
