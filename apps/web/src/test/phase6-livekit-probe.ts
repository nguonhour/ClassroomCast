import { Room, RoomEvent, Track } from 'livekit-client';

interface MediaProbe {
  frames: number;
  sid: string | null;
  room: Room;
}

interface MediaGrant {
  token: string;
  livekitUrl: string;
}

declare global {
  interface Window {
    mediaProbe?: MediaProbe;
  }
}

export async function connectProbe(
  grant: MediaGrant,
  publish: boolean,
  withAudio = false,
) {
  const room = new Room();
  const probe: MediaProbe = { frames: 0, sid: null, room };
  window.mediaProbe = probe;
  room.on(RoomEvent.TrackSubscribed, (track, publication) => {
    if (track.kind !== Track.Kind.Video) return;
    const video = track.attach();
    if (!(video instanceof HTMLVideoElement)) return;
    video.muted = true;
    document.body.appendChild(video);
    const received = () => {
      probe.frames++;
      video.requestVideoFrameCallback(received);
    };
    video.requestVideoFrameCallback(received);
    probe.sid = publication.trackSid;
    void video.play();
  });
  try {
    await room.connect(grant.livekitUrl, grant.token);
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : 'unrecognized connection error';
    throw new Error(
      `LiveKit ${publish ? 'publisher' : 'subscriber'} connection failed: ${detail}`,
    );
  }
  if (publish) {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create the synthetic video track.');
    let frame = 0;
    const timer = window.setInterval(() => {
      ctx.fillStyle = frame++ % 2 ? 'red' : 'blue';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }, 100);
    const [track] = canvas.captureStream(10).getVideoTracks();
    if (!track) throw new Error('Unable to capture the synthetic video track.');
    room.on(RoomEvent.Disconnected, () => window.clearInterval(timer));
    const publication = await room.localParticipant.publishTrack(track, {
      source: Track.Source.ScreenShare,
    });
    probe.sid = publication.trackSid;
    if (withAudio) {
      const context = new AudioContext();
      const output = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0.01;
      tone.connect(gain).connect(output);
      tone.start();
      room.once(RoomEvent.Disconnected, () => {
        tone.stop();
        void context.close();
      });
      const [audio] = output.stream.getAudioTracks();
      await room.localParticipant.publishTrack(audio, {
        source: Track.Source.ScreenShareAudio,
      });
    }
  }
}
