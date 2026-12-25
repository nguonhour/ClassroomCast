import { Mic, MicOff, MonitorUp, Pause, Play, Square } from 'lucide-react';
import { en } from '@/shared/i18n/en';
import { Button } from '@/shared/ui';

export interface BroadcastControlsBarProps {
  /** True when attached to a live classroom (UI06); false for UI07 local preview. */
  isLiveClass: boolean;
  hasHeroCta: boolean;
  isStreamActive: boolean;
  isPicking: boolean;
  isStopping: boolean;
  isUnconfirmed: boolean;
  isLive: boolean;
  isPausing: boolean;
  isPaused: boolean;
  isResuming: boolean;
  hasMicTrack: boolean;
  micMuted: boolean;
  onStartShare: () => void;
  onPause: () => void;
  onResume: () => void;
  onRequestStop: () => void;
  onRetryStop: () => void;
  onToggleMic: () => void;
}

/**
 * T16.44, T16.45, T16.46 · Teacher broadcast control toolbar (UI06 / UI07).
 * Provides Share screen, Pause / Resume, Stop sharing (opens confirmation dialog),
 * Retry stop (unresolved cleanup), and Microphone toggle with explicit state labels.
 */
export function BroadcastControlsBar({
  isLiveClass,
  hasHeroCta,
  isStreamActive,
  isPicking,
  isStopping,
  isUnconfirmed,
  isLive,
  isPausing,
  isPaused,
  isResuming,
  hasMicTrack,
  micMuted,
  onStartShare,
  onPause,
  onResume,
  onRequestStop,
  onRetryStop,
  onToggleMic,
}: BroadcastControlsBarProps) {
  const copy = en.classroom.screenCapture;
  const busyTransition = isPausing || isResuming || isStopping;
  const micEffectivelyOn = hasMicTrack && !micMuted;

  if (isUnconfirmed) {
    return (
      <div className="flex flex-wrap items-center gap-2.5">
        <Button onClick={onRetryStop} variant="primary">
          {copy.retryStop}
        </Button>
      </div>
    );
  }

  if (!isStreamActive) {
    return (
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          loading={isPicking || isStopping}
          onClick={onStartShare}
          variant={hasHeroCta ? 'hero' : 'primary'}
        >
          {!isPicking && !isStopping && (
            <MonitorUp
              aria-hidden="true"
              className="size-[18px]"
              strokeWidth={2}
            />
          )}
          {isStopping
            ? en.status.sharing.stopping
            : isPicking
              ? copy.startingButton
              : copy.shareButton}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {isLiveClass && (isLive || isPausing) && (
        <Button
          disabled={busyTransition}
          loading={isPausing}
          onClick={onPause}
          variant="secondary"
        >
          {!isPausing && (
            <Pause aria-hidden="true" className="size-4" strokeWidth={2} />
          )}
          {isPausing ? copy.pausingButton : copy.pauseButton}
        </Button>
      )}

      {isLiveClass && (isPaused || isResuming) && (
        <Button
          disabled={busyTransition}
          loading={isResuming}
          onClick={onResume}
          variant={hasHeroCta ? 'hero' : 'primary'}
        >
          {!isResuming && (
            <Play aria-hidden="true" className="size-4" strokeWidth={2} />
          )}
          {isResuming ? copy.resumingButton : copy.resumeButton}
        </Button>
      )}

      {!isLiveClass && (
        <Button
          disabled={busyTransition}
          onClick={onStartShare}
          variant="secondary"
        >
          <MonitorUp
            aria-hidden="true"
            className="size-[18px]"
            strokeWidth={2}
          />
          {copy.changeSourceButton}
        </Button>
      )}

      <Button
        disabled={busyTransition}
        onClick={onRequestStop}
        variant="danger"
      >
        <Square aria-hidden="true" className="size-4" strokeWidth={2} />
        {copy.stopButton}
      </Button>

      <Button
        aria-pressed={micEffectivelyOn}
        disabled={isStopping}
        onClick={onToggleMic}
        variant="secondary"
      >
        {micEffectivelyOn ? (
          <MicOff aria-hidden="true" className="size-4" strokeWidth={2} />
        ) : (
          <Mic aria-hidden="true" className="size-4" strokeWidth={2} />
        )}
        {!hasMicTrack
          ? copy.micEnableButton
          : micMuted
            ? copy.micUnmuteButton
            : copy.micMuteButton}
      </Button>
    </div>
  );
}
