import type {
  BroadcastActionResponse,
  BroadcastStatusResponse,
  BroadcastVerificationResponse,
  PublishMediaTokenResponse,
} from '@classroomcast/shared';
import type { Room } from 'livekit-client';
import { staffApiFetch } from '@/shared/lib/api-client';

export class SharingDenied extends Error {}
export class AlreadySharing extends Error {}

export function createPublication(id: string, onLost: () => void) {
  const path = '/sessions/' + encodeURIComponent(id) + '/';
  let room: Room | undefined;
  let stopped = false;
  let trackSid: string | undefined;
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

  async function start(stream: MediaStream) {
    const { Room, RoomEvent, Track } = await import('livekit-client');
    checkActive();
    // Joining twice with the teacher identity would disconnect the other device.
    const status = await request<BroadcastStatusResponse>('broadcast');
    if (status.broadcast) throw new AlreadySharing();
    checkActive();
    const grant = await request<PublishMediaTokenResponse>('media-token', {});
    checkActive();
    if (grant.role !== 'publisher') throw new SharingDenied();
    const current = new Room();
    room = current;
    current.on(RoomEvent.Disconnected, () => {
      if (!stopped) onLost();
    });
    await current.connect(grant.livekitUrl, grant.token, {
      autoSubscribe: false,
    });
    if (stopped) await current.disconnect();
    checkActive();
    const video = await current.localParticipant.publishTrack(
      stream.getVideoTracks()[0],
      {
        source: Track.Source.ScreenShare,
      },
    );
    checkActive();
    const sound = stream.getAudioTracks()[0];
    if (sound) {
      await current.localParticipant.publishTrack(sound, {
        source: Track.Source.ScreenShareAudio,
      });
      checkActive();
    }
    trackSid = video.trackSid;
    registration = request<BroadcastActionResponse>('actions', {
      action: 'START_BROADCAST',
      operationId: crypto.randomUUID(),
      publicationReference: trackSid,
    });
    const { broadcast } = await registration;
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

  async function close() {
    stopped = true;
    await room?.disconnect();
    if (!registration) return;
    // A lost START response may still have created a broadcast. Only stop ours.
    await registration.catch(() => undefined);
    const { broadcast } = await request<BroadcastStatusResponse>('broadcast');
    if (!broadcast || broadcast.publicationReference !== trackSid) return;
    const result = await request<BroadcastActionResponse>('broadcast/stop', {
      operationId: crypto.randomUUID(),
      expectedVersion: broadcast.publicationVersion,
    });
    if (
      result.broadcast.broadcastState !== 'STOPPED' ||
      result.operation.resultState !== 'CONFIRMED'
    )
      throw new Error('Stop unconfirmed');
  }

  return {
    start,
    stop: () =>
      (closing ??= close().catch((error: unknown) => {
        closing = undefined;
        throw error;
      })),
  };
}
