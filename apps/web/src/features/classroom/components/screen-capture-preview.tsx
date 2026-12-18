import type { ClassroomSharingState } from '@classroomcast/shared';
import { MonitorUp, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import { getSharingStatusDisplay } from '../status-helpers';

import {
  createPublication,
  previousTrack,
  AlreadySharing,
  SharingDenied,
} from '../teacher-publication';

type CaptureSourceOption = 'screen' | 'window' | 'tab';

type LocalCaptureStatus =
  | 'idle'
  | 'picking'
  | 'preview'
  | 'live'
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
  /** Show source preference radio cards and sound checkbox above the stage. */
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
      return 'LIVE';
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
 * Calls the browser's real navigator.mediaDevices.getDisplayMedia(), binds the
 * MediaStream to a dark #0D1117 stage <video>, and cleans up all tracks cleanly
 * on Stop sharing, browser native "Stop sharing" bar, or unmount.
 */
export function ScreenCapturePreview({
  onSharingStateChange,
  classroomId,
  hasHeroCta = false,
  showSetupOptions = true,
}: ScreenCapturePreviewProps) {
  const [source, setSource] = useState<CaptureSourceOption>('screen');
  const [shareAudio, setShareAudio] = useState(true);
  const [status, setStatus] = useState<LocalCaptureStatus>(() =>
    classroomId && previousTrack(classroomId) ? 'stopping' : 'idle',
  );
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

  const publication = useRef<ReturnType<typeof createPublication> | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const element = videoRef.current;
    return () => {
      generation.current = -1;
      endedCleanupRef.current?.();
      streamRef.current?.getTracks().forEach((track) => track.stop());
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

  async function handleStartCapture() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      updateStatus('unsupported');
      return;
    }
    const attempt = ++generation.current;
    const previous = streamRef.current;
    if (!previous) updateStatus('picking');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(
        buildDisplayConstraints(source, shareAudio),
      );
    } catch (error) {
      if (attempt === generation.current && !previous)
        updateStatus(classifyCaptureError(error));
      return;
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
    releaseCurrentStream();
    streamRef.current = stream;
    setHasAudioTrack(stream.getAudioTracks().length > 0);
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
        await active.start(stream);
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

  const sharingDisplay = getSharingStatusDisplay(toSharingState(status));
  const isLive = status === 'live' || status === 'preview';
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
    status === 'idle' || isLive || isPicking || status === 'stopping'
      ? null
      : feedback[status];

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
              label={status === 'preview' ? copy.preview : sharingDisplay.label}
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
              {isPicking || status === 'stopping'
                ? sharingDisplay.label
                : status === 'stopped'
                  ? copy.stageRestart
                  : copy.stageIdle}
            </p>
          )}
        </div>

        {/* Live accessible status / failure notice */}
        {isLive && (
          <p className="text-[13px] text-ink-2" role="status">
            {classroomId ? copy.shared : copy.stageActiveNote}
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
          {status === 'unconfirmed' ? (
            <Button onClick={() => void finish('stopped')}>
              {copy.retryStop}
            </Button>
          ) : !isLive ? (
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
                  ? en.classroom.screenCapture.startingButton
                  : en.classroom.screenCapture.shareButton}
            </Button>
          ) : (
            <>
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
                  {en.classroom.screenCapture.changeSourceButton}
                </Button>
              )}
              <Button onClick={() => void finish('stopped')} variant="danger">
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
