import type {
  ClassroomNetworkState,
  ClassroomSharingState,
  ClassroomState,
  MediaAccessResult,
  StudentConnectionState,
  WaitingParticipantState,
} from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import type { StatusTone } from '@/shared/ui';

export interface StatusDisplay {
  label: string;
  tone: StatusTone;
}

/** Exact SKILL.md §4 Class status labels and tones. */
export function getClassStatusDisplay(
  state: ClassroomState,
  mediaClosureUnresolved = false,
): StatusDisplay {
  if (state === 'ENDING' && mediaClosureUnresolved) {
    return {
      label: en.status.class.cleanupUnresolved,
      tone: 'danger',
    };
  }
  switch (state) {
    case 'CREATED':
      return { label: en.status.class.created, tone: 'neutral' };
    case 'OPEN':
      return { label: en.status.class.open, tone: 'success' };
    case 'ENDING':
      return { label: en.status.class.ending, tone: 'info' };
    case 'ENDED':
      return { label: en.status.class.ended, tone: 'neutral' };
  }
}

/** Exact SKILL.md §4 Sharing status labels and tones (separate from class). */
export function getSharingStatusDisplay(
  state: ClassroomSharingState,
): StatusDisplay {
  switch (state) {
    case 'NOT_SHARING':
      return { label: en.status.sharing.notSharing, tone: 'neutral' };
    case 'STARTING':
      return { label: en.status.sharing.starting, tone: 'info' };
    case 'LIVE':
      return { label: en.status.sharing.live, tone: 'live' };
    case 'PAUSED':
      return { label: en.status.sharing.paused, tone: 'warning' };
    case 'STOPPING':
      return { label: en.status.sharing.stopping, tone: 'info' };
    case 'STOPPED':
      return { label: en.status.sharing.stopped, tone: 'neutral' };
    case 'PROBLEM':
      return { label: en.status.sharing.problem, tone: 'danger' };
  }
}

/** Exact SKILL.md §4 Network status labels and tones (separate from class & sharing). */
export function getNetworkStatusDisplay(
  state: ClassroomNetworkState | 'DEGRADED' | 'UNRESOLVED',
): StatusDisplay {
  switch (state) {
    case 'NO_RESTRICTIONS':
      return { label: en.status.network.noRestrictions, tone: 'neutral' };
    case 'APPLYING':
      return { label: en.status.network.applying, tone: 'info' };
    case 'VERIFIED':
      return { label: en.status.network.verified, tone: 'success' };
    case 'CHECK_FAILED':
    case 'DEGRADED':
      return { label: en.status.network.checkFailed, tone: 'warning' };
    case 'RESTORING':
      return { label: en.status.network.restoring, tone: 'info' };
    case 'RESTORED':
      return { label: en.status.network.restored, tone: 'success' };
    case 'RESTORE_FAILED':
    case 'UNRESOLVED':
      return { label: en.status.network.restoreFailed, tone: 'danger' };
  }
}

/** Exact SKILL.md §4 Student admission status label and tone (independent of connection). */
export function getAdmissionStatusDisplay(
  admissionState: WaitingParticipantState,
): StatusDisplay {
  switch (admissionState) {
    case 'PENDING':
      return { label: en.status.student.waiting, tone: 'warning' };
    case 'ADMITTED':
      return { label: en.status.student.inClass, tone: 'success' };
    case 'REJECTED':
      return { label: en.status.student.rejected, tone: 'neutral' };
    case 'REMOVED':
      return { label: en.status.student.removed, tone: 'danger' };
    case 'BLOCKED':
      return { label: en.status.student.blocked, tone: 'danger' };
  }
}

export type DerivedConnectionCategory =
  'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED' | 'NONE';

/**
 * Separate connection indicator (T16.10, SKILL.md §4):
 * - A dropped connection for an admitted student is "Reconnecting…" (warning), never removal.
 * - Pending/rejected participants do not have an active stream connection yet.
 * - Removed/blocked participants with unresolved cleanup keep showing "Connected" if the
 *   server still reports them connected (D23: never claim disconnection before confirmation).
 */
export function getConnectionCategory(
  admissionState: WaitingParticipantState,
  connectionState: StudentConnectionState,
  sharingState: ClassroomSharingState,
  mediaAccess: MediaAccessResult | null = null,
): DerivedConnectionCategory {
  if (admissionState === 'PENDING' || admissionState === 'REJECTED') {
    return 'NONE';
  }
  if (admissionState === 'ADMITTED') {
    if (connectionState === 'CONNECTED') return 'CONNECTED';
    if (
      connectionState === 'RECONNECTING' ||
      (connectionState === 'DISCONNECTED' &&
        sharingState !== 'STOPPED' &&
        sharingState !== 'NOT_SHARING')
    ) {
      return 'RECONNECTING';
    }
    return 'DISCONNECTED';
  }
  if (connectionState === 'CONNECTED' && mediaAccess === 'UNRESOLVED') {
    return 'CONNECTED';
  }
  return 'DISCONNECTED';
}

export function getConnectionStatusDisplay(
  admissionState: WaitingParticipantState,
  connectionState: StudentConnectionState,
  sharingState: ClassroomSharingState,
  mediaAccess: MediaAccessResult | null = null,
): StatusDisplay | null {
  const category = getConnectionCategory(
    admissionState,
    connectionState,
    sharingState,
    mediaAccess,
  );
  switch (category) {
    case 'CONNECTED':
      return {
        label: en.classroom.participants.connectionConnected,
        tone:
          admissionState === 'REMOVED' || admissionState === 'BLOCKED'
            ? 'warning'
            : 'success',
      };
    case 'RECONNECTING':
      return {
        label: en.classroom.participants.connectionReconnecting,
        tone: 'warning',
      };
    case 'DISCONNECTED':
      return {
        label: en.classroom.participants.connectionDisconnected,
        tone: 'neutral',
      };
    case 'NONE':
      return null;
  }
}

/**
 * Video-access indicator (UI08 "Video access", T16.10, D23).
 * Never claims video access ended before the media server confirms it.
 */
export function getVideoAccessDisplay(params: {
  admissionState: WaitingParticipantState;
  sharingState: ClassroomSharingState;
  mediaAccess: MediaAccessResult | null;
  pendingRevocation?: boolean;
}): StatusDisplay | null {
  if (params.pendingRevocation) {
    return {
      label: en.classroom.participants.videoRemovalRequested,
      tone: 'info',
    };
  }
  if (
    params.admissionState === 'REMOVED' ||
    params.admissionState === 'BLOCKED'
  ) {
    if (params.mediaAccess === 'ENDED') {
      return {
        label: en.classroom.participants.videoEndedConfirmed,
        tone: 'success',
      };
    }
    if (params.mediaAccess === 'UNRESOLVED') {
      return {
        label: en.classroom.participants.videoUnresolved,
        tone: 'danger',
      };
    }
    return null;
  }
  if (params.admissionState === 'ADMITTED') {
    if (params.sharingState === 'LIVE') {
      return {
        label: en.classroom.participants.videoReceiving,
        tone: 'success',
      };
    }
    if (params.sharingState === 'PAUSED') {
      return {
        label: en.classroom.participants.videoPaused,
        tone: 'warning',
      };
    }
  }
  return null;
}

/** Exact SKILL.md §4 combined Student status chip (used in compact live table). */
export function getParticipantStatusDisplay(
  admissionState: WaitingParticipantState,
  connectionState: StudentConnectionState,
  sharingState: ClassroomSharingState,
): StatusDisplay {
  if (
    admissionState === 'ADMITTED' &&
    // Stopping the broadcast disconnects every viewer without changing admission.
    (connectionState === 'RECONNECTING' ||
      (connectionState === 'DISCONNECTED' && sharingState !== 'STOPPED'))
  ) {
    return { label: en.status.student.reconnecting, tone: 'warning' };
  }
  return getAdmissionStatusDisplay(admissionState);
}

export function formatTime24(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
