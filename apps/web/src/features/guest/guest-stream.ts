import type {
  BroadcastStateNotice,
  StudentStreamConnectResponse,
  StudentStreamStatusResponse,
} from '@classroomcast/shared';
import type { RemoteTrack, Room } from 'livekit-client';
import { apiFetch } from '@/shared/lib/api-client';
import { connectRealtime } from '@/shared/lib/realtime';

export type StreamState =
  'waiting' | 'paused' | 'playing' | 'failed' | 'unavailable' | 'reconnecting';

export function watchGuestStream(
  classroomId: string,
  video: HTMLVideoElement,
  audio: HTMLElement,
  show: (state: StreamState) => void,
  verify: () => void,
) {
  const path = '/sessions/' + encodeURIComponent(classroomId) + '/stream/';
  let stopped = false;
  let polling = false;
  let repoll = false;
  let timer: number | undefined;
  let playbackTimer: number | undefined;
  function watchPlayback() {
    window.clearTimeout(playbackTimer);
    playbackTimer = window.setTimeout(() => show('failed'), 15000);
  }
  function playing() {
    if (!room || !video.srcObject) return;
    window.clearTimeout(playbackTimer);
    show('playing');
  }
  function buffering() {
    if (room) watchPlayback();
  }
  let room: Room | undefined;
  let broadcastId: string | undefined;
  let registered = false;
  const attached = new Map<RemoteTrack, HTMLMediaElement>();

  function detach(track: RemoteTrack) {
    const element = attached.get(track);
    if (!element) return;
    track.detach(element);
    attached.delete(track);
    if (element !== video) element.remove();
    else if (!stopped && room) {
      show('reconnecting');
      watchPlayback();
    }
  }

  function leave() {
    window.clearTimeout(playbackTimer);
    const old = room;
    room = undefined;
    broadcastId = undefined;
    for (const track of attached.keys()) detach(track);
    void old?.disconnect();
    if (registered) {
      registered = false;
      void apiFetch(path + 'disconnect', {
        method: 'POST',
        keepalive: true,
      }).catch(() => {});
    }
  }

  async function connect(id: string) {
    const { Room, RoomEvent, Track } = await import('livekit-client');
    if (stopped) return;
    const response = await apiFetch(path + 'connect', {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      if (stopped) return;
      if ([401, 403].includes(response.status)) {
        stop();
        return verify();
      }
      if (response.status === 409) return show('waiting');
      throw new Error('Connection unavailable');
    }
    registered = true;
    const grant = (await response.json()) as StudentStreamConnectResponse;
    if (
      stopped ||
      grant.classroomSessionId !== classroomId ||
      grant.role !== 'subscriber' ||
      grant.broadcast.id !== id ||
      grant.broadcast.broadcastState !== 'BROADCASTING'
    ) {
      leave();
      return;
    }
    const current = new Room();
    room = current;
    broadcastId = id;
    watchPlayback();
    current.on(RoomEvent.TrackSubscriptionFailed, () => {
      if (current === room && !video.srcObject) show('failed');
    });
    current.on(RoomEvent.TrackSubscribed, (track, _, publisher) => {
      if (current !== room || !publisher.identity.startsWith('teacher:'))
        return;
      if (
        track.source === Track.Source.ScreenShare &&
        track.kind === Track.Kind.Video
      ) {
        for (const [old, element] of attached)
          if (element === video) detach(old);
        attached.set(track, video);
        track.attach(video);
        void video.play().catch(() => {
          if (current === room && attached.has(track)) show('failed');
        });
      } else if (
        track.kind === Track.Kind.Audio &&
        (track.source === Track.Source.ScreenShareAudio ||
          track.source === Track.Source.Microphone)
      ) {
        const element = document.createElement('audio');
        element.volume = Number(audio.dataset.volume);
        audio.appendChild(element);
        attached.set(track, element);
        track.attach(element);
        // LiveKit sets muted during attach, so restore the guest's choice afterward.
        element.muted = audio.dataset.muted === 'true';
        void element.play().catch(() => {
          if (room === current && attached.has(track))
            audio.dispatchEvent(new Event('soundblocked'));
        });
      }
    });
    current.on(RoomEvent.TrackUnsubscribed, detach);
    current.on(RoomEvent.Reconnecting, () => {
      if (current === room) {
        show('reconnecting');
        watchPlayback();
      }
    });
    current.on(RoomEvent.Reconnected, () => {
      if (current !== room) return;
      if (video.srcObject && !video.paused && video.readyState >= 3) playing();
      else watchPlayback();
    });
    current.on(RoomEvent.Disconnected, () => {
      if (current === room) {
        leave();
        show('reconnecting');
      }
    });
    await current.connect(grant.livekitUrl, grant.token);
    if (current !== room) await current.disconnect();
  }

  async function poll() {
    if (stopped) return;
    if (polling) {
      repoll = true;
      return;
    }
    polling = true;
    window.clearTimeout(timer);
    try {
      const response = await apiFetch(path + 'status', {
        signal: AbortSignal.timeout(12000),
      });
      if (stopped) return;
      if ([401, 403].includes(response.status)) {
        leave();
        verify();
        return;
      }
      if (!response.ok) throw new Error('Status unavailable');
      const status = (await response.json()) as StudentStreamStatusResponse;
      if (stopped) return;
      if (
        status.classroomState !== 'OPEN' ||
        status.admissionState !== 'ADMITTED'
      ) {
        leave();
        verify();
        return;
      }
      const live = status.broadcast;
      if (live?.broadcastState !== 'BROADCASTING') {
        leave();
        show(live?.broadcastState === 'PAUSED' ? 'paused' : 'waiting');
      } else if (broadcastId !== live.id) {
        leave();
        show('waiting');
        await connect(live.id);
      }
    } catch {
      leave();
      if (!stopped) show('unavailable');
    } finally {
      polling = false;
    }
    if (stopped) return;
    if (repoll) {
      repoll = false;
      void poll();
      return;
    }
    timer = window.setTimeout(poll, 3000);
  }

  // T16.52: React immediately to backend-authoritative broadcast state events
  // while keeping 3-second polling as fallback when a socket event is missed.
  const disconnectRealtime = connectRealtime(
    { kind: 'guest', classroomId },
    {
      'broadcast:state': (notice: BroadcastStateNotice) => {
        if (stopped || notice.classroomSessionId !== classroomId) return;
        if (notice.state === 'PAUSED') {
          leave();
          show('paused');
        } else if (notice.state === 'STOPPED') {
          leave();
          show('waiting');
        } else if (notice.state === 'FAILED') {
          leave();
          show('unavailable');
        }
        void poll();
      },
      'session:ready': () => {
        if (!stopped) void poll();
      },
    },
  );

  function stop() {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    disconnectRealtime?.();
    leave();
  }
  function restore(event: PageTransitionEvent) {
    if (event.persisted) verify();
  }
  video.addEventListener('playing', playing);
  video.addEventListener('waiting', buffering);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', restore);
  void poll();
  return () => {
    video.removeEventListener('playing', playing);
    video.removeEventListener('waiting', buffering);
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('pageshow', restore);
    stop();
  };
}
