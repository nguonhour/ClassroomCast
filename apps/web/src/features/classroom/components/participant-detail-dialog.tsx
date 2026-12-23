import type {
  ClassroomSharingState,
  ParticipantSummary,
} from '@classroomcast/shared';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui';
import { getParticipantApi } from '../participant-api';
import { formatTime24 } from '../status-helpers';
import { ParticipantStatusIndicator } from './participant-status-indicator';

export interface ParticipantDetailDialogProps {
  open: boolean;
  classroomId: string;
  participant: ParticipantSummary | null;
  sharingState: ClassroomSharingState;
  pendingRevocation?: boolean;
  onOpenChange: (open: boolean) => void;
  onParticipantLoaded?: (participant: ParticipantSummary) => void;
}

interface DetailFetchState {
  participantId: string;
  participant: ParticipantSummary | null;
  error: boolean;
}

/**
 * T16.02 / T16.10 · Single-participant live status detail dialog.
 * Loads fresh status from `GET /api/sessions/:id/participants/:pid` and shows
 * only fields present in `ParticipantSummary` (no raw IDs or credentials).
 */
export function ParticipantDetailDialog({
  open,
  classroomId,
  participant,
  sharingState,
  pendingRevocation = false,
  onOpenChange,
  onParticipantLoaded,
}: ParticipantDetailDialogProps) {
  const [detailState, setDetailState] = useState<DetailFetchState | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const participantId = participant?.participantId ?? null;

  useEffect(() => {
    if (!open || !participantId) return;
    let active = true;

    async function load() {
      const result = await getParticipantApi(classroomId, participantId!);
      if (!active) return;
      if (result.status === 'ok') {
        setDetailState({
          participantId: participantId!,
          participant: result.participant,
          error: false,
        });
        onParticipantLoaded?.(result.participant);
      } else {
        setDetailState({
          participantId: participantId!,
          participant: null,
          error: true,
        });
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [open, classroomId, participantId, onParticipantLoaded]);

  const handleManualRefresh = useCallback(async () => {
    if (!participantId) return;
    setRefreshing(true);
    const result = await getParticipantApi(classroomId, participantId);
    setRefreshing(false);
    if (result.status === 'ok') {
      setDetailState({
        participantId,
        participant: result.participant,
        error: false,
      });
      onParticipantLoaded?.(result.participant);
    } else {
      setDetailState((prev) => ({
        participantId,
        participant:
          prev?.participantId === participantId ? prev.participant : null,
        error: true,
      }));
    }
  }, [classroomId, participantId, onParticipantLoaded]);

  const currentDetail =
    detailState && detailState.participantId === participantId
      ? detailState
      : null;
  const loading =
    refreshing || (open && Boolean(participantId) && !currentDetail);
  const loadError = Boolean(currentDetail?.error);
  const displayed = currentDetail?.participant ?? participant;

  const copy = en.classroom.participants;
  const displayName = displayed?.displayName?.trim() || copy.unnamedStudent;

  const timelineRows: Array<{ label: string; value: string }> = displayed
    ? [
        {
          label: copy.detailFieldRequestedAt,
          value: formatTime24(displayed.requestedAt),
        },
        ...(displayed.admittedAt
          ? [
              {
                label: copy.detailFieldAdmittedAt,
                value: formatTime24(displayed.admittedAt),
              },
            ]
          : []),
        ...(displayed.lastSeenAt
          ? [
              {
                label: copy.detailFieldLastSeenAt,
                value: formatTime24(displayed.lastSeenAt),
              },
            ]
          : []),
        ...(displayed.rejectedAt
          ? [
              {
                label: copy.detailFieldRejectedAt,
                value: formatTime24(displayed.rejectedAt),
              },
            ]
          : []),
        ...(displayed.removedAt
          ? [
              {
                label: copy.detailFieldRemovedAt,
                value: formatTime24(displayed.removedAt),
              },
            ]
          : []),
        ...(displayed.blockedAt
          ? [
              {
                label: copy.detailFieldBlockedAt,
                value: formatTime24(displayed.blockedAt),
              },
            ]
          : []),
      ]
    : [];

  return (
    <Dialog onOpenChange={onOpenChange} open={open && Boolean(displayed)}>
      <DialogContent>
        {displayed && (
          <>
            <DialogHeader>
              <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                {copy.detailDialogEyebrow}
              </p>
              <DialogTitle>{displayName}</DialogTitle>
              <DialogDescription>
                {loading ? copy.detailLoading : copy.aboutBlockingBody}
              </DialogDescription>
            </DialogHeader>

            {loadError && (
              <div
                className="rounded-lg border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-[13px] text-ink"
                role="status"
              >
                {copy.detailLoadError}
              </div>
            )}

            <dl className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-paper p-3.5 text-sm sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-semibold text-ink-3">
                  {copy.detailFieldAdmission}
                </dt>
                <dd className="m-0">
                  <ParticipantStatusIndicator
                    admissionState={displayed.admissionState}
                    connectionState={displayed.connectionState}
                    mediaAccess={displayed.mediaAccess}
                    sharingState={sharingState}
                    variant="admission"
                  />
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-semibold text-ink-3">
                  {copy.detailFieldConnection}
                </dt>
                <dd className="m-0">
                  <ParticipantStatusIndicator
                    admissionState={displayed.admissionState}
                    connectionState={displayed.connectionState}
                    mediaAccess={displayed.mediaAccess}
                    sharingState={sharingState}
                    variant="connection"
                  />
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-semibold text-ink-3">
                  {copy.detailFieldVideoAccess}
                </dt>
                <dd className="m-0">
                  <ParticipantStatusIndicator
                    admissionState={displayed.admissionState}
                    connectionState={displayed.connectionState}
                    mediaAccess={displayed.mediaAccess}
                    pendingRevocation={pendingRevocation}
                    sharingState={sharingState}
                    variant="video"
                  />
                </dd>
              </div>
            </dl>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
              {timelineRows.map((row) => (
                <div className="flex flex-col gap-0.5" key={row.label}>
                  <dt className="text-xs font-semibold text-ink-3">
                    {row.label}
                  </dt>
                  <dd className="m-0 font-mono text-[13px] text-ink">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>

            <DialogFooter>
              <Button
                disabled={loading}
                onClick={() => {
                  void handleManualRefresh();
                }}
                variant="secondary"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={loading ? 'size-4 animate-spin' : 'size-4'}
                  strokeWidth={2}
                />
                {loading
                  ? copy.detailRefreshingButton
                  : copy.detailRefreshButton}
              </Button>
              <Button onClick={() => onOpenChange(false)} variant="primary">
                {copy.detailCloseButton}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
