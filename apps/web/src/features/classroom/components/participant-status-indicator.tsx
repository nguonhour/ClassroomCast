import type {
  AdmissionState,
  ClassroomSharingState,
  MediaAccessResult,
  StudentConnectionState,
} from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import { StatusChip } from '@/shared/ui';
import {
  getAdmissionStatusDisplay,
  getConnectionStatusDisplay,
  getVideoAccessDisplay,
} from '../status-helpers';

export interface ParticipantStatusIndicatorProps {
  admissionState: AdmissionState;
  connectionState: StudentConnectionState;
  sharingState: ClassroomSharingState;
  mediaAccess?: MediaAccessResult | null;
  pendingRevocation?: boolean;
  /** Compact inline layout (combined) or individual table cell chip. */
  variant?: 'admission' | 'connection' | 'video' | 'combined';
}

/**
 * T16.10 · Participant status indicator (SKILL.md §4).
 * Keeps admission state, connection state (including "Reconnecting…"), and
 * video-access revocation outcome visually distinct with explicit text labels.
 */
export function ParticipantStatusIndicator({
  admissionState,
  connectionState,
  sharingState,
  mediaAccess = null,
  pendingRevocation = false,
  variant = 'combined',
}: ParticipantStatusIndicatorProps) {
  const admission = getAdmissionStatusDisplay(admissionState);
  const connection = getConnectionStatusDisplay(
    admissionState,
    connectionState,
    sharingState,
    mediaAccess,
  );
  const video = getVideoAccessDisplay({
    admissionState,
    sharingState,
    mediaAccess,
    pendingRevocation,
  });

  if (variant === 'admission') {
    return <StatusChip label={admission.label} tone={admission.tone} />;
  }

  if (variant === 'connection') {
    if (!connection) {
      return (
        <span className="text-sm text-ink-3">
          {en.classroom.participants.connectionNone}
        </span>
      );
    }
    return <StatusChip label={connection.label} tone={connection.tone} />;
  }

  if (variant === 'video') {
    if (!video) {
      return (
        <span className="text-[13px] text-ink-3">
          {en.classroom.participants.videoNone}
        </span>
      );
    }
    return <StatusChip label={video.label} tone={video.tone} />;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusChip label={admission.label} tone={admission.tone} />
      {connection && (
        <StatusChip label={connection.label} tone={connection.tone} />
      )}
      {video && <StatusChip label={video.label} tone={video.tone} />}
    </div>
  );
}
