import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@/shared/ui';
import { rememberGuestClass } from '../guest-api';
import { watchGuestStream, type StreamState } from '../guest-stream';

const text = en.guestClass;

export function GuestPlayer({
  classroomId,
  verify,
}: {
  classroomId: string;
  verify: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLDivElement>(null);
  const [state, show] = useState<StreamState>('waiting');
  const [attempt, retry] = useState(0);
  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(1);
  const [full, setFull] = useState(false);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    rememberGuestClass(classroomId);
    const container = audio.current!;
    const onFull = () => setFull(document.fullscreenElement === stage.current);
    const onBlocked = () => {
      setMuted(true);
      setBlocked(true);
    };
    document.addEventListener('fullscreenchange', onFull);
    container.addEventListener('soundblocked', onBlocked);
    const stop = watchGuestStream(
      classroomId,
      video.current!,
      container,
      show,
      verify,
    );
    return () => {
      container.removeEventListener('soundblocked', onBlocked);
      document.removeEventListener('fullscreenchange', onFull);
      stop();
    };
  }, [classroomId, verify, attempt]);

  useEffect(() => {
    for (const element of Array.from(
      audio.current!.querySelectorAll('audio'),
    )) {
      element.volume = volume;
      element.muted = muted;
    }
  }, [volume, muted]);

  function toggleSound() {
    setBlocked(false);
    setMuted(!muted);
    if (muted) {
      for (const element of Array.from(
        audio.current!.querySelectorAll('audio'),
      )) {
        element.muted = false;
        void element.play().catch(() => {
          if (!element.isConnected) return;
          setMuted(true);
          setBlocked(true);
        });
      }
    }
  }

  return (
    <div
      ref={stage}
      className="flex w-full flex-col justify-center overflow-hidden rounded-[14px] bg-stage text-stage-ink"
    >
      <div className="relative aspect-video min-h-0 w-full">
        <video
          ref={video}
          className="absolute inset-0 size-full object-contain"
          aria-label={text.screen}
          muted
          autoPlay
          playsInline
          onError={() => show('failed')}
        />
        <div ref={audio} data-volume={volume} data-muted={muted} />
        {state !== 'playing' && (
          <div
            role="status"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage px-4 text-center"
          >
            <p className="text-lg font-semibold text-white">
              {state === 'waiting' ? text.waitingForScreenTitle : text[state]}
            </p>
            {state === 'waiting' && (
              <p className="max-w-md text-sm">{text.waitingForScreenBody}</p>
            )}
            {(state === 'failed' || state === 'unavailable') && (
              <Button
                variant="secondary"
                onClick={() => {
                  setBlocked(false);
                  show('waiting');
                  retry((n) => n + 1);
                }}
              >
                {text.retry}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            aria-pressed={muted}
            onClick={toggleSound}
          >
            {muted ? text.unmute : text.mute}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            {text.volume}
            <input
              className="h-11 w-24"
              type="range"
              min="0"
              max="100"
              value={Math.round(volume * 100)}
              onChange={(e) => setVolume(Number(e.target.value) / 100)}
            />
          </label>
          {blocked && <span role="status">{text.blocked}</span>}
        </div>
        <div className="flex gap-2">
          {document.fullscreenEnabled && (
            <Button
              variant="secondary"
              onClick={() => {
                const change = full
                  ? document.exitFullscreen()
                  : stage.current?.requestFullscreen();
                void change?.catch(() => setFull(false));
              }}
            >
              {full ? text.exit : text.full}
            </Button>
          )}
          <Dialog>
            <DialogTrigger asChild>
              <Button
                variant="secondary"
                onClick={() => {
                  if (full) void document.exitFullscreen();
                }}
              >
                {text.leaveButton}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogTitle>{text.leaveTitle}</DialogTitle>
              <DialogDescription>{text.leaveHint}</DialogDescription>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="secondary">{text.stay}</Button>
                </DialogClose>
                <Button asChild>
                  <Link to="/" onClick={() => rememberGuestClass(null)}>
                    {text.leave}
                  </Link>
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  );
}
