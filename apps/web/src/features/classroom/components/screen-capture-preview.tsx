import type { ClassroomSharingState } from '@classroomcast/shared';
import { Mic, MicOff, MonitorUp, Pause, Play, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  classifyMicError,
  detectSystemAudioCapability,
  isSystemAudioConstraintError,
  type CaptureSourceOption,
} from '../audio-capabilities';
import { getSharingStatusDisplay } from '../status-helpers';
import {
  AlreadySharing,
  CaptureEndedError,
  createPublication,
  previousTrack,
  SharingDenied,
} from '../teacher-publication';

type LocalCaptureStatus =
  | 'idle'
  | 'picking'
  | 'preview'
  | 'live'
  | 'pausing'
  | 'paused'
  | 'resuming'
  | 'cancelled'
  | 'denied'
  | 'captureFailed'
  | 'sharingFailed'
  | 'sharingDenied'
  | 'alreadySharing'
  | 'unconfirmed'
  | 'stopping'
  | 'unsupported'
  | 'stopped';

export interface ScreenCapturePreviewProps {
  classroomId?: string;
  /** Notifies parent classroom state when local sharing status changes. */
  onSharingStateChange?: (state: ClassroomSharingState) => void;
  /** Use the saffron hero CTA when this component holds the page's primary step. */
  hasHeroCta?: boolean;
  /** Show source preference radio cards and sound checkboxes above the stage. */
  showSetupOptions?: boolean;
}

function toSharingState(status: LocalCaptureStatus): ClassroomSharingState {
  switch (status) {
    case 'preview':
    case 'idle':
    case 'cancelled':
      return 'NOT_SHARING';
    case 'picking':
      return 'STARTING';
    case 'live':
    case 'pausing':
      return 'LIVE';
    case 'paused':
    case 'resuming':
      return 'PAUSED';
    case 'stopped':
      return 'STOPPED';
    case 'stopping':
      return 'STOPPING';
    default:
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

function classifyCaptureError(
  error: unknown,
): 'cancelled' | 'denied' | 'captureFailed' {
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
  return 'captureFailed';
}

const SOURCE_OPTIONS: readonly CaptureSourceOption[] = [
  'screen',
  'window',
  'tab',
];

/**
 * UI07 is local-only. UI06 publishes to the open classroom after consent.
 * Supports screen capture, supported system/tab audio with graceful video-only
 * fallback (T16.43), optional microphone capture & live mute toggle (T16.42),
 * Pause/Resume controls (T16.39, T16.40), and confirmed Stop (T16.41).
 */
export function ScreenCapturePreview({
  onSharingStateChange,
  classroomId,
  hasHeroCta = false,
  showSetupOptions = true,
}: ScreenCapturePreviewProps) {
  const [source, setSource] = useState<CaptureSourceOption>('screen');
  const [shareAudio, setShareAudio] = useState(true);
  const [shareMic, setShareMic] = useState(false);
  const [status, setStatus] = useState<LocalCaptureStatus>(() =>
    classroomId && previousTrack(classroomId) ? 'stopping' : 'idle',
  );
  const [hasAudioTrack, setHasAudioTrack] = useState(false);
  const [hasMicTrack, setHasMicTrack] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const endedCleanupRef = useRef<(() => void) | null>(null);

  const audioCapability = useMemo(() => detectSystemAudioCapability(), []);

  const updateStatus = useCallback(
    (next: LocalCaptureStatus) => {
      setStatus(next);
      onSharingStateChange?.(toSharingState(next));
    },
    [onSharingStateChange],
  );

  const releaseMicStream = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
    setHasMicTrack(false);
    setMicMuted(false);
  }, []);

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
    releaseMicStream();
  }, [releaseMicStream]);

  const publication = useRef<ReturnType<typeof createPublication> | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const element = videoRef.current;
    return () => {
      generation.current = -1;
      endedCleanupRef.current?.();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (element) element.srcObject = null;
      void publication.current?.stop().catch(() => {});
    };
  }, []);

  const recovery = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (!classroomId || !previousTrack(classroomId)) return;
    let cancelled = false;
    recovery.current ??= createPublication(classroomId, () => {}).prepare();
    void recovery.current.then(
      () => {
        if (!cancelled) updateStatus('stopped');
      },
      (error: unknown) => {
        if (!cancelled)
          updateStatus(
            error instanceof AlreadySharing
              ? 'alreadySharing'
              : error instanceof SharingDenied
                ? 'sharingDenied'
                : 'sharingFailed',
          );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [classroomId, updateStatus]);

  async function finish(next: LocalCaptureStatus) {
    const attempt = ++generation.current;
    setControlError(null);
    setAudioNotice(null);
    setMicError(null);
    releaseCurrentStream();
    const active = publication.current;
    if (active) {
      updateStatus('stopping');
      try {
        await active.stop();
        publication.current = null;
      } catch {
        if (attempt === generation.current) updateStatus('unconfirmed');
        return;
      }
    }
    if (attempt === generation.current) updateStatus(next);
  }

  async function acquireMicrophone(): Promise<MediaStream | null> {
    const copy = en.classroom.screenCapture;
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError(copy.micUnsupported);
      return null;
    }
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      const audioTrack = micStream.getAudioTracks()[0];
      if (!audioTrack || audioTrack.readyState === 'ended') {
        micStream.getTracks().forEach((t) => t.stop());
        setMicError(copy.micUnavailable);
        return null;
      }
      setMicError(null);
      return micStream;
    } catch (error) {
      const kind = classifyMicError(error);
      setMicError(
        kind === 'denied'
          ? copy.micDenied
          : kind === 'notFound'
            ? copy.micNotFound
            : copy.micUnavailable,
      );
      return null;
    }
  }

  async function handleStartCapture() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      updateStatus('unsupported');
      return;
    }
    const copy = en.classroom.screenCapture;
    const attempt = ++generation.current;
    const previous = streamRef.current;
    setControlError(null);
    setAudioNotice(null);
    setMicError(null);
    if (!previous) updateStatus('picking');

    let stream: MediaStream;
    let fellBackToVideoOnly = false;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(
        buildDisplayConstraints(source, shareAudio),
      );
    } catch (error) {
      if (shareAudio && isSystemAudioConstraintError(error)) {
        // T16.43: Browser rejected system/tab audio constraint; retry cleanly
        // with video only so the teacher can still share their screen.
        try {
          stream = await navigator.mediaDevices.getDisplayMedia(
            buildDisplayConstraints(source, false),
          );
          fellBackToVideoOnly = true;
        } catch (fallbackError) {
          if (attempt === generation.current && !previous)
            updateStatus(classifyCaptureError(fallbackError));
          return;
        }
      } else {
        if (attempt === generation.current && !previous)
          updateStatus(classifyCaptureError(error));
        return;
      }
    }

    const track = stream.getVideoTracks()[0];
    if (
      attempt !== generation.current ||
      !track ||
      track.readyState === 'ended'
    ) {
      stream.getTracks().forEach((t) => t.stop());
      if (attempt === generation.current && !previous)
        updateStatus('captureFailed');
      return;
    }

    let micStream: MediaStream | null = null;
    if (shareMic) {
      micStream = await acquireMicrophone();
      if (attempt !== generation.current) {
        stream.getTracks().forEach((t) => t.stop());
        micStream?.getTracks().forEach((t) => t.stop());
        return;
      }
    }

    releaseCurrentStream();
    streamRef.current = stream;
    const capturedDisplayAudio = stream.getAudioTracks().length > 0;
    setHasAudioTrack(capturedDisplayAudio);
    if (fellBackToVideoOnly) {
      setAudioNotice(copy.systemAudioFallbackNotice);
    } else if (shareAudio && !capturedDisplayAudio) {
      setAudioNotice(copy.systemAudioMissingNotice);
    }

    if (micStream) {
      micStreamRef.current = micStream;
      setHasMicTrack(true);
      setMicMuted(false);
    }

    const ended = () => {
      void finish('stopped');
    };
    track.addEventListener('ended', ended);
    const warnBeforeReload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnBeforeReload);
    window.addEventListener('pagehide', ended);
    endedCleanupRef.current = () => {
      track.removeEventListener('ended', ended);
      window.removeEventListener('beforeunload', warnBeforeReload);
      window.removeEventListener('pagehide', ended);
    };
    if (videoRef.current) videoRef.current.srcObject = stream;

    if (classroomId) {
      const active = createPublication(classroomId, () => {
        if (attempt === generation.current) void finish('sharingFailed');
      });
      publication.current = active;
      try {
        await active.start(stream, {
          micTrack: micStream?.getAudioTracks()[0],
        });
      } catch (error) {
        if (attempt === generation.current)
          await finish(
            error instanceof SharingDenied
              ? 'sharingDenied'
              : error instanceof AlreadySharing
                ? 'alreadySharing'
                : 'sharingFailed',
          );
        return;
      }
    }
    if (attempt === generation.current)
      updateStatus(classroomId ? 'live' : 'preview');
  }

  async function handlePause() {
    const active = publication.current;
    if (!active || status !== 'live') return;
    const attempt = generation.current;
    setControlError(null);
    updateStatus('pausing');
    try {
      await active.pause();
      if (attempt === generation.current) updateStatus('paused');
    } catch (error) {
      if (attempt !== generation.current) return;
      if (error instanceof SharingDenied) {
        await finish('sharingDenied');
        return;
      }
      updateStatus('live');
      setControlError(en.classroom.screenCapture.pauseFailed);
    }
  }

  async function handleResume() {
    const active = publication.current;
    if (!active || status !== 'paused') return;
    const attempt = generation.current;
    setControlError(null);
    updateStatus('resuming');
    try {
      await active.resume();
      if (attempt === generation.current) updateStatus('live');
    } catch (error) {
      if (attempt !== generation.current) return;
      if (error instanceof CaptureEndedError) {
        await finish('stopped');
        setControlError(en.classroom.screenCapture.resumeCaptureEnded);
        return;
      }
      if (error instanceof SharingDenied) {
        await finish('sharingDenied');
        return;
      }
      updateStatus('paused');
      setControlError(en.classroom.screenCapture.resumeFailed);
    }
  }

  async function handleToggleMic() {
    if (!hasMicTrack) {
      const micStream = await acquireMicrophone();
      if (!micStream) return;
      const audioTrack = micStream.getAudioTracks()[0];
      const active = publication.current;
      if (active) {
        try {
          await active.attachMic(audioTrack);
        } catch {
          micStream.getTracks().forEach((t) => t.stop());
          setMicError(en.classroom.screenCapture.micUnavailable);
          return;
        }
      }
      micStreamRef.current = micStream;
      setHasMicTrack(true);
      setMicMuted(false);
      return;
    }

    const nextMuted = !micMuted;
    const active = publication.current;
    if (active) {
      await active.setMicMuted(nextMuted);
    } else if (micStreamRef.current) {
      micStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
    setMicMuted(nextMuted);
  }

  const sharingDisplay = getSharingStatusDisplay(toSharingState(status));
  const isActiveShare =
    status === 'live' ||
    status === 'preview' ||
    status === 'paused' ||
    status === 'pausing' ||
    status === 'resuming';
  const isPausedState = status === 'paused' || status === 'resuming';
  const isPicking = status === 'picking';

  const copy = en.classroom.screenCapture;
  const feedback = {
    cancelled: copy.stageCancelled,
    denied: copy.stagePermissionDenied,
    unsupported: copy.stageUnsupported,
    stopped: copy.stageStopped,
    captureFailed: copy.captureFailed,
    sharingFailed: copy.sharingFailed,
    sharingDenied: copy.sharingDenied,
    alreadySharing: copy.alreadySharing,
    unconfirmed: copy.unconfirmed,
  };
  const stageFeedback =
    status === 'idle' || isActiveShare || isPicking || status === 'stopping'
      ? null
      : feedback[status];

  const systemAudioWarning =
    shareAudio && !audioCapability.supportsSystemAudio
      ? audioCapability.supportsTabAudio && source !== 'tab'
        ? copy.systemAudioTabOnlyWarning
        : !audioCapability.supportsTabAudio
          ? copy.systemAudioUnsupportedWarning
          : null
      : null;

  return (
    <Card aria-labelledby="screen-capture-heading">
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="text-[17px] leading-6 font-semibold text-ink"
            id="screen-capture-heading"
          >
            {copy.heading}
          </h2>
          <div aria-live="polite" className="flex flex-wrap items-center gap-2">
            <StatusChip
              label={status === 'preview' ? copy.preview : sharingDisplay.label}
              tone={sharingDisplay.tone}
            />
            {isActiveShare && (
              <StatusChip
                label={hasAudioTrack ? copy.audioOnChip : copy.audioOffChip}
                tone={hasAudioTrack ? 'success' : 'neutral'}
              />
            )}
            {isActiveShare && hasMicTrack && (
              <StatusChip
                label={
                  micMuted || isPausedState ? copy.micMutedChip : copy.micOnChip
                }
                tone={micMuted || isPausedState ? 'neutral' : 'success'}
              />
            )}
          </div>
        </div>

        {/* Dark #0D1117 stage per SKILL.md §5 */}
        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-[14px] bg-stage text-stage-ink">
          <video
            aria-label={copy.previewLabel}
            autoPlay
            className={cn(
              'h-full w-full object-contain',
              isActiveShare && !isPausedState ? 'block' : 'hidden',
            )}
            muted
            playsInline
            ref={videoRef}
          />
          {(!isActiveShare || isPausedState) && (
            <p className="max-w-md px-6 text-center text-[15px] leading-6 text-stage-ink">
              {isPausedState
                ? copy.stagePaused
                : isPicking || status === 'stopping'
                  ? sharingDisplay.label
                  : status === 'stopped'
                    ? copy.stageRestart
                    : copy.stageIdle}
            </p>
          )}
        </div>

        {/* Live accessible status / failure notices */}
        {isActiveShare && (
          <p className="text-[13px] text-ink-2" role="status">
            {isPausedState
              ? copy.pausedNote
              : classroomId
                ? copy.shared
                : copy.stageActiveNote}
          </p>
        )}

        {audioNotice && isActiveShare && (
          <div
            aria-live="polite"
            className="rounded-lg bg-sand px-3.5 py-2.5 text-sm text-ink-2"
            role="status"
          >
            {audioNotice}
          </div>
        )}

        {micError && (
          <div
            className="rounded-lg border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-ink"
            role="alert"
          >
            {micError}
          </div>
        )}

        {controlError && (
          <div
            className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-ink"
            role="alert"
          >
            {controlError}
          </div>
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

        {toSharingState(status) === 'PROBLEM' && (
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
              {copy.sourceHeading}
            </p>

            <div
              aria-labelledby="capture-source-heading"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
              role="radiogroup"
            >
              {SOURCE_OPTIONS.map((option) => {
                const selected = source === option;
                const optionCopy = copy.sources[option];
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
                      {optionCopy.title}
                    </strong>
                    <span className="text-xs leading-relaxed text-ink-2">
                      {optionCopy.hint}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 pt-1 text-sm text-ink">
              <input
                checked={shareMic}
                className="mt-0.5 size-5 accent-indigo"
                onChange={(e) => setShareMic(e.target.checked)}
                type="checkbox"
              />
              <span className="flex flex-col gap-0.5">
                <strong className="font-semibold">{copy.micOptionLabel}</strong>
                <span className="text-xs text-ink-2">{copy.micOptionHint}</span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 pt-1 text-sm text-ink">
              <input
                checked={shareAudio}
                className="mt-0.5 size-5 accent-indigo"
                onChange={(e) => setShareAudio(e.target.checked)}
                type="checkbox"
              />
              <span className="flex flex-col gap-0.5">
                <strong className="font-semibold">
                  {copy.shareAudioLabel}
                </strong>
                <span className="text-xs text-ink-2">
                  {copy.shareAudioHint}
                </span>
              </span>
            </label>

            {systemAudioWarning && (
              <div
                className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs leading-relaxed text-ink"
                role="note"
              >
                {systemAudioWarning}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {status === 'unconfirmed' ? (
            <Button onClick={() => void finish('stopped')}>
              {copy.retryStop}
            </Button>
          ) : !isActiveShare ? (
            <Button
              loading={isPicking || status === 'stopping'}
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
              {status === 'stopping'
                ? sharingDisplay.label
                : isPicking
                  ? copy.startingButton
                  : copy.shareButton}
            </Button>
          ) : (
            <>
              {classroomId && (status === 'live' || status === 'pausing') && (
                <Button
                  loading={status === 'pausing'}
                  onClick={() => void handlePause()}
                  variant="secondary"
                >
                  {status !== 'pausing' && (
                    <Pause
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                  )}
                  {status === 'pausing' ? copy.pausingButton : copy.pauseButton}
                </Button>
              )}
              {classroomId && isPausedState && (
                <Button
                  loading={status === 'resuming'}
                  onClick={() => void handleResume()}
                  variant="hero"
                >
                  {status !== 'resuming' && (
                    <Play
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                  )}
                  {status === 'resuming'
                    ? copy.resumingButton
                    : copy.resumeButton}
                </Button>
              )}
              {!classroomId && (
                <Button
                  onClick={() => void handleStartCapture()}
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
              <Button onClick={() => void finish('stopped')} variant="danger">
                <Square aria-hidden="true" className="size-4" strokeWidth={2} />
                {copy.stopButton}
              </Button>
              <Button
                aria-pressed={hasMicTrack ? !micMuted : false}
                onClick={() => void handleToggleMic()}
                variant="secondary"
              >
                {hasMicTrack && !micMuted ? (
                  <MicOff
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={2}
                  />
                ) : (
                  <Mic aria-hidden="true" className="size-4" strokeWidth={2} />
                )}
                {!hasMicTrack
                  ? copy.micEnableButton
                  : micMuted
                    ? copy.micUnmuteButton
                    : copy.micMuteButton}
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
