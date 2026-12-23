import type {
  BroadcastActionResponse,
  BroadcastStatusResponse,
  BroadcastVerificationResponse,
  PublishMediaTokenResponse,
} from '@classroomcast/shared';
import type { LocalTrackPublication, Room } from 'livekit-client';
import { staffApiFetch } from '@/shared/lib/api-client';

export class SharingDenied extends Error {}
export class AlreadySharing extends Error {}
export class CaptureEndedError extends Error {}

export function previousTrack(id: string) {
  try {
    return sessionStorage.getItem('classroomcast.publication.' + id);
  } catch {
    return null;
  }
}

type MutablePublication = Pick<LocalTrackPublication, 'trackSid'> & {
  mute?: () => Promise<unknown> | void;
  unmute?: () => Promise<unknown> | void;
};

async function setPublicationMuted(
  pub: MutablePublication | undefined,
  track: MediaStreamTrack | undefined,
  muted: boolean,
) {
  if (track) track.enabled = !muted;
  if (muted) await pub?.mute?.();
  else await pub?.unmute?.();
}

export function createPublication(id: string, onLost: () => void) {
  const path = '/sessions/' + encodeURIComponent(id) + '/';
  let room: Room | undefined;
  let stopped = false;
  let paused = false;
  let trackSid: string | undefined;
  let broadcastVersion: number | undefined;
  let videoTrack: MediaStreamTrack | undefined;
  let screenAudioTrack: MediaStreamTrack | undefined;
  let micTrack: MediaStreamTrack | undefined;
  let videoPub: MutablePublication | undefined;
  let screenAudioPub: MutablePublication | undefined;
  let micPub: MutablePublication | undefined;
  let micUserMuted = false;
  let registration: Promise<BroadcastActionResponse> | undefined;
  let closing: Promise<void> | undefined;

  async function request<T>(route: string, body?: object): Promise<T> {
    const response = await staffApiFetch(path + route, {
      signal: AbortSignal.timeout(12000),
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    if ([401, 403].includes(response.status)) throw new SharingDenied();
    if (!response.ok) throw new Error('Sharing request failed');
    return response.json() as Promise<T>;
  }

  function checkActive() {
    if (stopped) throw new Error('Sharing cancelled');
  }

  const key = 'classroomcast.publication.' + id;
  function remember(sid?: string) {
    try {
      if (sid) sessionStorage.setItem(key, sid);
      else if (sessionStorage.getItem(key) === trackSid)
        sessionStorage.removeItem(key);
    } catch {
      // Without storage, never automatically stop a previous publication.
    }
  }

  async function prepare() {
    const previous = previousTrack(id);
    const { broadcast } = await request<BroadcastStatusResponse>('broadcast');
    checkActive();
    if (broadcast) {
      // Only recover this tab's missing track. Never evict a live publisher.
      if (!previous || previous !== broadcast.publicationReference)
        throw new AlreadySharing();
      const verification =
        await request<BroadcastVerificationResponse>('broadcast/verify');
      checkActive();
      if (verification.sfuStatus === 'unreachable')
        throw new Error('Cannot verify previous share');
      if (
        verification.broadcastId !== broadcast.id ||
        verification.sfuStatus !== 'not_found'
      )
        throw new AlreadySharing();
      try {
        await stopBroadcast(broadcast.publicationVersion);
      } catch (error) {
        // The previous page may have completed its stop concurrently.
        const latest = await request<BroadcastStatusResponse>('broadcast');
        if (latest.broadcast) throw error;
      }
    }
    if (previous && previousTrack(id) === previous) {
      try {
        sessionStorage.removeItem(key);
      } catch {
        // Recheck server status on the next share.
      }
    }
  }

  async function start(
    stream: MediaStream,
    options?: { micTrack?: MediaStreamTrack },
  ) {
    const { Room, RoomEvent, Track } = await import('livekit-client');
    checkActive();
    await prepare();
    checkActive();
    const grant = await request<PublishMediaTokenResponse>('media-token', {});
    checkActive();
    if (grant.role !== 'publisher') throw new SharingDenied();
    // LiveKit's beforeunload handler would disconnect even on Cancel.
    // ScreenCapturePreview releases capture and publication on pagehide.
    const current = new Room({ disconnectOnPageLeave: false });
    room = current;
    current.on(RoomEvent.Disconnected, () => {
      if (!stopped) onLost();
    });
    await current.connect(grant.livekitUrl, grant.token, {
      autoSubscribe: false,
    });
    if (stopped) await current.disconnect();
    checkActive();
    videoTrack = stream.getVideoTracks()[0];
    videoPub = (await current.localParticipant.publishTrack(videoTrack, {
      source: Track.Source.ScreenShare,
    })) as MutablePublication;
    checkActive();
    screenAudioTrack = stream.getAudioTracks()[0];
    if (screenAudioTrack) {
      screenAudioPub = (await current.localParticipant.publishTrack(
        screenAudioTrack,
        {
          source: Track.Source.ScreenShareAudio,
        },
      )) as MutablePublication;
      checkActive();
    }
    if (options?.micTrack) {
      micTrack = options.micTrack;
      micUserMuted = false;
      micPub = (await current.localParticipant.publishTrack(micTrack, {
        source: Track.Source.Microphone,
      })) as MutablePublication;
      checkActive();
    }
    trackSid = videoPub.trackSid;
    remember(trackSid);
    registration = request<BroadcastActionResponse>('actions', {
      action: 'START_BROADCAST',
      operationId: crypto.randomUUID(),
      publicationReference: trackSid,
    });
    const { broadcast } = await registration;
    broadcastVersion = broadcast.publicationVersion;
    checkActive();
    const result =
      await request<BroadcastVerificationResponse>('broadcast/verify');
    if (
      result.sfuStatus !== 'confirmed' ||
      result.broadcastId !== broadcast.id ||
      result.trackSid !== trackSid
    )
      throw new Error('Sharing could not be verified');
  }

  /**
   * Pauses delivery of teacher video and audio tracks without ending the class
   * or dropping admitted viewers (T16.39, BR05).
   *
   * TODO(D08): muting both screen audio and microphone while paused follows the
   * candidate D08 direction until finalized.
   */
  async function pause() {
    checkActive();
    if (!room || !trackSid) throw new Error('No active share to pause');
    const result = await request<BroadcastActionResponse>('actions', {
      action: 'PAUSE_BROADCAST',
      operationId: crypto.randomUUID(),
      expectedVersion: broadcastVersion,
    });
    broadcastVersion = result.broadcast.publicationVersion;
    paused = true;
    await setPublicationMuted(videoPub, videoTrack, true);
    await setPublicationMuted(screenAudioPub, screenAudioTrack, true);
    await setPublicationMuted(micPub, micTrack, true);
    return result;
  }

  /**
   * Resumes a paused share after checking that the local capture track is still
   * alive, re-checking server authorization and class state, and confirming
   * active SFU publication (T16.40, F07).
   */
  async function resume() {
    checkActive();
    if (
      !room ||
      !trackSid ||
      !videoTrack ||
      videoTrack.readyState === 'ended'
    ) {
      throw new CaptureEndedError('Shared screen ended while paused');
    }
    const result = await request<BroadcastActionResponse>('actions', {
      action: 'RESUME_BROADCAST',
      operationId: crypto.randomUUID(),
      expectedVersion: broadcastVersion,
    });
    broadcastVersion = result.broadcast.publicationVersion;
    paused = false;
    await setPublicationMuted(videoPub, videoTrack, false);
    await setPublicationMuted(screenAudioPub, screenAudioTrack, false);
    if (!micUserMuted) {
      await setPublicationMuted(micPub, micTrack, false);
    }
    const verification =
      await request<BroadcastVerificationResponse>('broadcast/verify');
    if (
      verification.sfuStatus !== 'confirmed' ||
      verification.broadcastId !== result.broadcast.id ||
      verification.trackSid !== trackSid
    ) {
      throw new Error('Sharing could not be verified after resume');
    }
    return result;
  }

  /** Publishes an optional microphone track onto the active LiveKit room (T16.42). */
  async function attachMic(track: MediaStreamTrack) {
    checkActive();
    if (!room) throw new Error('No active room for microphone');
    const { Track } = await import('livekit-client');
    micTrack = track;
    micUserMuted = false;
    micPub = (await room.localParticipant.publishTrack(track, {
      source: Track.Source.Microphone,
    })) as MutablePublication;
    if (paused) {
      await setPublicationMuted(micPub, micTrack, true);
    }
  }

  /** Toggles the teacher's microphone mute state cleanly (T16.42). */
  async function setMicMuted(muted: boolean) {
    micUserMuted = muted;
    if (!micTrack) return;
    if (paused) {
      // Keep mic muted while the broadcast is paused (TODO(D08)).
      await setPublicationMuted(micPub, micTrack, true);
      return;
    }
    await setPublicationMuted(micPub, micTrack, muted);
  }

  async function detachMic() {
    const track = micTrack;
    micTrack = undefined;
    micPub = undefined;
    micUserMuted = false;
    if (track && room?.localParticipant?.unpublishTrack) {
      await room.localParticipant.unpublishTrack(track).catch(() => undefined);
    }
  }

  async function close() {
    stopped = true;
    paused = false;
    await room?.disconnect();
    if (!registration) return;
    // A lost START response may still have created a broadcast. Only stop ours.
    await registration.catch(() => undefined);
    const { broadcast } = await request<BroadcastStatusResponse>('broadcast');
    if (!broadcast || broadcast.publicationReference !== trackSid) return;
    await stopBroadcast(broadcast.publicationVersion);
    remember();
  }

  async function stopBroadcast(expectedVersion: number) {
    const result = await request<BroadcastActionResponse>('broadcast/stop', {
      operationId: crypto.randomUUID(),
      expectedVersion,
    });
    if (
      result.broadcast.broadcastState !== 'STOPPED' ||
      result.operation.resultState !== 'CONFIRMED'
    )
      throw new Error('Stop unconfirmed');
  }

  return {
    prepare,
    start,
    pause,
    resume,
    attachMic,
    setMicMuted,
    detachMic,
    stop: () =>
      (closing ??= close().catch((error: unknown) => {
        closing = undefined;
        throw error;
      })),
  };
}
