import type { ClassroomSharingState } from '@classroomcast/shared';
import { MonitorUp, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import { getSharingStatusDisplay } from '../status-helpers';

type CaptureSourceOption = 'screen' | 'window' | 'tab';

type LocalCaptureStatus =
  | 'idle'
  | 'picking'
  | 'live'
  | 'cancelled'
  | 'denied'
  | 'unsupported'
  | 'stopped';

export interface ScreenCapturePreviewProps {
  /** Notifies parent classroom state when local sharing status changes. */
  onSharingStateChange?: (state: ClassroomSharingState) => void;
  /** Use the saffron hero CTA when this component holds the page's primary step. */
  hasHeroCta?: boolean;
  /** Show source preference radio cards and sound checkbox above the stage. */
  showSetupOptions?: boolean;
}

function toSharingState(status: LocalCaptureStatus): ClassroomSharingState {
  switch (status) {
    case 'idle':
    case 'cancelled':
      return 'NOT_SHARING';
    case 'picking':
      return 'STARTING';
    case 'live':
      return 'LIVE';
    case 'stopped':
      return 'STOPPED';
    case 'denied':
    case 'unsupported':
      return 'PROBLEM';
  }
}

function buildDisplayConstraints(
  source: CaptureSourceOption,
  shareAudio: boolean,
): DisplayMediaStreamOptions {
  const displaySurface =
    source === 'screen'
      ? 'monitor'
      : source === 'window'
        ? 'window'
        : 'browser';
  return {
    video: { displaySurface } as MediaTrackConstraints,
    audio: shareAudio,
  };
}

function classifyCaptureError(error: unknown): 'cancelled' | 'denied' {
  if (error && typeof error === 'object') {
    const name = 'name' in error ? String(error.name) : '';
    const message = 'message' in error ? String(error.message) : '';
    if (name === 'AbortError') {
      return 'cancelled';
    }
    if (name === 'NotAllowedError') {
      if (/system|policy|blocked/i.test(message)) {
        return 'denied';
      }
      return 'cancelled';
    }
  }
  return 'denied';
}

const SOURCE_OPTIONS: readonly CaptureSourceOption[] = [
  'screen',
  'window',
  'tab',
];

/**
 * Local screen capture preview & cancellation handler — T13.80, T13.87 (UI06/UI07).
 * Calls the browser's real navigator.mediaDevices.getDisplayMedia(), binds the
 * MediaStream to a dark #0D1117 stage <video>, and cleans up all tracks cleanly
 * on Stop sharing, browser native "Stop sharing" bar, or unmount.
 */
export function ScreenCapturePreview({
  onSharingStateChange,
  hasHeroCta = false,
  showSetupOptions = true,
}: ScreenCapturePreviewProps) {
  const [source, setSource] = useState<CaptureSourceOption>('screen');
  const [shareAudio, setShareAudio] = useState(true);
  const [status, setStatus] = useState<LocalCaptureStatus>('idle');
  const [hasAudioTrack, setHasAudioTrack] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const endedCleanupRef = useRef<(() => void) | null>(null);

  const updateStatus = useCallback(
    (next: LocalCaptureStatus) => {
      setStatus(next);
      onSharingStateChange?.(toSharingState(next));
    },
    [onSharingStateChange],
  );

  const releaseCurrentStream = useCallback(() => {
    endedCleanupRef.current?.();
    endedCleanupRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setHasAudioTrack(false);
  }, []);

  // Always stop browser capture tracks when navigating away.
  useEffect(() => {
    return () => {
      endedCleanupRef.current?.();
      endedCleanupRef.current = null;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  // Keep <video>.srcObject attached whenever status transitions to live.
  useEffect(() => {
    if (status === 'live' && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [status]);

  async function handleStartCapture() {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      updateStatus('unsupported');
      return;
    }

    const hadLiveStream = status === 'live' && streamRef.current !== null;
    if (!hadLiveStream) {
      updateStatus('picking');
    }

    try {
      const nextStream = await navigator.mediaDevices.getDisplayMedia(
        buildDisplayConstraints(source, shareAudio),
      );

      // Only release any previous stream after the teacher picks a replacement.
      releaseCurrentStream();
      streamRef.current = nextStream;

      const audioTracks = nextStream.getAudioTracks();
      setHasAudioTrack(audioTracks.length > 0);

      const primaryVideoTrack = nextStream.getVideoTracks()[0];
      if (primaryVideoTrack) {
        const handleTrackEnded = () => {
          releaseCurrentStream();
          updateStatus('stopped');
        };
        primaryVideoTrack.addEventListener('ended', handleTrackEnded);
        endedCleanupRef.current = () => {
          primaryVideoTrack.removeEventListener('ended', handleTrackEnded);
        };
      }

      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
      }
      updateStatus('live');
    } catch (error) {
      if (hadLiveStream) {
        // Keep the existing live capture running if "Change what you share" was cancelled.
        return;
      }
      updateStatus(classifyCaptureError(error));
    }
  }

  function handleStopCapture() {
    releaseCurrentStream();
    updateStatus('stopped');
  }

  const sharingDisplay = getSharingStatusDisplay(toSharingState(status));
  const isLive = status === 'live';
  const isPicking = status === 'picking';

  const stageFeedback =
    status === 'cancelled'
      ? en.classroom.screenCapture.stageCancelled
      : status === 'denied'
        ? en.classroom.screenCapture.stagePermissionDenied
        : status === 'unsupported'
          ? en.classroom.screenCapture.stageUnsupported
          : status === 'stopped'
            ? en.classroom.screenCapture.stageStopped
            : en.classroom.screenCapture.stageIdle;

  return (
    <Card aria-labelledby="screen-capture-heading">
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="text-[17px] leading-6 font-semibold text-ink"
            id="screen-capture-heading"
          >
            {en.classroom.screenCapture.heading}
          </h2>
          <div aria-live="polite" className="flex flex-wrap items-center gap-2">
            <StatusChip
              label={sharingDisplay.label}
              tone={sharingDisplay.tone}
            />
            {isLive && (
              <StatusChip
                label={
                  hasAudioTrack
                    ? en.classroom.screenCapture.audioOnChip
                    : en.classroom.screenCapture.audioOffChip
                }
                tone={hasAudioTrack ? 'success' : 'neutral'}
              />
            )}
          </div>
        </div>

        {/* Dark #0D1117 stage per SKILL.md §5 */}
        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-[14px] bg-stage text-stage-ink">
          <video
            aria-label={en.classroom.screenCapture.previewLabel}
            autoPlay
            className={cn(
              'h-full w-full object-contain',
              isLive ? 'block' : 'hidden',
            )}
            muted
            playsInline
            ref={videoRef}
          />
          {!isLive && (
            <p className="max-w-md px-6 text-center text-[15px] leading-6 text-stage-ink">
              {en.classroom.screenCapture.stageIdle}
            </p>
          )}
        </div>

        {/* Live accessible status / failure notice */}
        {status === 'live' && (
          <p className="text-[13px] text-ink-2" role="status">
            {en.classroom.screenCapture.stageActiveNote}
          </p>
        )}

        {(status === 'cancelled' || status === 'stopped') && (
          <div
            aria-live="polite"
            className="rounded-lg bg-sand px-3.5 py-2.5 text-sm text-ink-2"
            role="status"
          >
            {stageFeedback}
          </div>
        )}

        {(status === 'denied' || status === 'unsupported') && (
          <div
            className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-ink"
            role="alert"
          >
            {stageFeedback}
          </div>
        )}

        {showSetupOptions && (
          <div className="flex flex-col gap-3 rounded-[10px] border border-line bg-paper p-4">
            <p
              className="text-sm font-semibold text-ink"
              id="capture-source-heading"
            >
              {en.classroom.screenCapture.sourceHeading}
            </p>

            <div
              aria-labelledby="capture-source-heading"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
              role="radiogroup"
            >
              {SOURCE_OPTIONS.map((option) => {
                const selected = source === option;
                const copy = en.classroom.screenCapture.sources[option];
                return (
                  <button
                    aria-checked={selected}
                    className={cn(
                      'flex min-h-[44px] flex-col gap-1 rounded-[10px] border p-3 text-left transition-colors',
                      selected
                        ? 'border-2 border-indigo bg-indigo-soft'
                        : 'border-line bg-surface hover:bg-sand',
                    )}
                    key={option}
                    onClick={() => setSource(option)}
                    role="radio"
                    type="button"
                  >
                    <strong className="text-sm font-semibold text-ink">
                      {copy.title}
                    </strong>
                    <span className="text-xs leading-relaxed text-ink-2">
                      {copy.hint}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 pt-1 text-sm text-ink">
              <input
                checked={shareAudio}
                className="mt-0.5 size-5 accent-indigo"
                onChange={(e) => setShareAudio(e.target.checked)}
                type="checkbox"
              />
              <span className="flex flex-col gap-0.5">
                <strong className="font-semibold">
                  {en.classroom.screenCapture.shareAudioLabel}
                </strong>
                <span className="text-xs text-ink-2">
                  {en.classroom.screenCapture.shareAudioHint}
                </span>
              </span>
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {!isLive ? (
            <Button
              loading={isPicking}
              onClick={() => void handleStartCapture()}
              variant={hasHeroCta ? 'hero' : 'primary'}
            >
              {!isPicking && (
                <MonitorUp
                  aria-hidden="true"
                  className="size-[18px]"
                  strokeWidth={2}
                />
              )}
              {isPicking
                ? en.classroom.screenCapture.startingButton
                : en.classroom.screenCapture.shareButton}
            </Button>
          ) : (
            <>
              <Button
                onClick={() => void handleStartCapture()}
                variant="secondary"
              >
                <MonitorUp
                  aria-hidden="true"
                  className="size-[18px]"
                  strokeWidth={2}
                />
                {en.classroom.screenCapture.changeSourceButton}
              </Button>
              <Button onClick={handleStopCapture} variant="danger">
                <Square aria-hidden="true" className="size-4" strokeWidth={2} />
                {en.classroom.screenCapture.stopButton}
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
