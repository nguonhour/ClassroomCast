import type { ClassroomSharingState } from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import { StatusChip } from '@/shared/ui';
import { getSharingStatusDisplay } from '../status-helpers';

export interface BroadcastStatusIndicatorProps {
  sharingState: ClassroomSharingState;
  /** True when showing a local-only UI07 preview rather than a live class broadcast. */
  isLocalPreview?: boolean;
  /** True when a screen/window stream is active (live, paused, or local preview). */
  isStreamActive: boolean;
  hasSystemAudio: boolean;
  hasMicTrack: boolean;
  micMuted: boolean;
  /** True when the broadcast is paused so microphone audio is temporarily silenced (TODO(D08)). */
  isPaused?: boolean;
}

/**
 * T16.47 · Teacher broadcast status indicator (UI06 / UI07, SKILL.md §4).
 * Clearly shows Starting…, Live, Paused, Stopping…, Stopped, Not sharing, or
 * Sharing problem alongside separate system-audio and microphone chips.
 */
export function BroadcastStatusIndicator({
  sharingState,
  isLocalPreview = false,
  isStreamActive,
  hasSystemAudio,
  hasMicTrack,
  micMuted,
  isPaused = false,
}: BroadcastStatusIndicatorProps) {
  const copy = en.classroom.screenCapture;
  const display = getSharingStatusDisplay(sharingState);
  const micActive = hasMicTrack && !micMuted && !isPaused;

  return (
    <div aria-live="polite" className="flex flex-wrap items-center gap-2">
      <StatusChip
        label={isLocalPreview ? copy.preview : display.label}
        tone={display.tone}
      />
      {isStreamActive && (
        <StatusChip
          label={hasSystemAudio ? copy.audioOnChip : copy.audioOffChip}
          tone={hasSystemAudio ? 'success' : 'neutral'}
        />
      )}
      {isStreamActive && hasMicTrack && (
        <StatusChip
          label={micActive ? copy.micOnChip : copy.micMutedChip}
          tone={micActive ? 'success' : 'neutral'}
        />
      )}
    </div>
  );
}
