import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { staffApiFetch, apiFetch } from '@/shared/lib/api-client';
import { connectRealtime } from '@/shared/lib/realtime';
import type { BroadcastStateNotice } from '@classroomcast/shared';
import { detectSystemAudioCapability } from './audio-capabilities';
import { getParticipantStatusDisplay } from './status-helpers';
import { ScreenCapturePreview } from './components/screen-capture-preview';
import { watchGuestStream } from '../guest/guest-stream';
import { GuestPlayer } from '../guest/components/guest-player';

vi.mock('@/shared/lib/api-client', () => ({
  staffApiFetch: vi.fn(),
  apiFetch: vi.fn(),
}));
const realtimeHandlers = new Map<string, (payload: unknown) => void>();
const disconnectRealtime = vi.fn();
vi.mock('@/shared/lib/realtime', () => ({
  connectRealtime: vi.fn(
    (
      _scope: unknown,
      handlers: Record<string, ((payload: unknown) => void) | undefined> = {},
    ) => {
      for (const [event, fn] of Object.entries(handlers)) {
        if (fn) realtimeHandlers.set(event, fn);
      }
      return disconnectRealtime;
    },
  ),
}));
const publish = vi.fn();
const unpublish = vi.fn();
const disconnect = vi.fn();
const events = new Map<string, () => void>();
vi.mock('livekit-client', () => ({
  Room: class {
    localParticipant = { publishTrack: publish, unpublishTrack: unpublish };
    connect = vi.fn();
    disconnect = disconnect;
    on(event: string, handler: () => void) {
      events.set(event, handler);
    }
  },
  RoomEvent: {
    Disconnected: 'lost',
    Reconnecting: 'reconnecting',
    TrackSubscriptionFailed: 'failed',
  },
  Track: {
    Source: {
      ScreenShare: 'screen',
      ScreenShareAudio: 'audio',
      Microphone: 'microphone',
    },
  },
}));

const capture = vi.fn();
const stop = vi.fn();
const client = vi.mocked(staffApiFetch);
const broadcast = {
  id: 'one',
  publicationReference: 'screen-id',
  publicationVersion: 1,
};
const json = (value: unknown) => Response.json(value);
const share = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  events.clear();
  realtimeHandlers.clear();
  const track = Object.assign(new EventTarget(), {
    stop,
    enabled: true,
    readyState: 'live',
  });
  capture.mockResolvedValue({
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => [],
  });
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: capture } });
  publish.mockResolvedValue({
    trackSid: 'screen-id',
    mute: vi.fn(),
    unmute: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('distinguishes capture failure from access denial and releases capture before retry', async () => {
  capture.mockRejectedValueOnce(new DOMException('busy', 'NotReadableError'));
  render(<ScreenCapturePreview classroomId="one" />);
  share();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /couldn’t be captured/,
  );
  expect(client).not.toHaveBeenCalled();
  client.mockResolvedValueOnce(new Response(null, { status: 403 }));
  share();
  await screen.findByText(/don’t have access to share/);
  expect(stop).toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it('discards browser capture that arrives after navigation', async () => {
  const view = render(<ScreenCapturePreview classroomId="one" />);
  share();
  view.unmount();
  await waitFor(() => expect(stop).toHaveBeenCalled());
  expect(client).not.toHaveBeenCalled();
});

function grant() {
  client
    .mockResolvedValueOnce(json({ broadcast: null }))
    .mockResolvedValueOnce(json({ role: 'publisher' }));
}

it('disconnects on rejected publication without recording a broadcast', async () => {
  grant();
  publish.mockRejectedValueOnce(new Error('offline'));
  render(<ScreenCapturePreview classroomId="one" />);
  share();
  await screen.findByText(/Screen sharing failed/);
  expect(client).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalled();
  expect(stop).toHaveBeenCalled();
});

it('requires confirmed publication, keeps an unresolved stop visible and retries only the stop', async () => {
  grant();
  client
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(json({ sfuStatus: 'unreachable' }))
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(
      json({ broadcast: { broadcastState: 'UNRESOLVED' } }),
    )
    .mockResolvedValueOnce(
      json({ broadcast: { ...broadcast, publicationVersion: 2 } }),
    )
    .mockResolvedValueOnce(
      json({
        broadcast: { broadcastState: 'STOPPED' },
        operation: { resultState: 'CONFIRMED' },
      }),
    );
  const status = vi.fn();
  render(
    <ScreenCapturePreview classroomId="one" onSharingStateChange={status} />,
  );
  share();
  fireEvent.click(await screen.findByText('Retry stop'));
  await screen.findByText('Stopped');
  expect(status).not.toHaveBeenCalledWith('LIVE');
  expect(capture).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(client.mock.calls.at(-1)?.[1]?.body))).toMatchObject(
    { expectedVersion: 2 },
  );
});

it('releases a verified share on connection loss without stopping another track', async () => {
  grant();
  client
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(
      json({
        sfuStatus: 'confirmed',
        broadcastId: 'one',
        trackSid: 'screen-id',
      }),
    )
    .mockResolvedValueOnce(
      json({ broadcast: { ...broadcast, publicationReference: 'other' } }),
    );
  render(<ScreenCapturePreview classroomId="one" />);
  share();
  await screen.findByText('Live');
  act(() => events.get('lost')?.());
  await screen.findByText(/Screen sharing failed/);
  expect(stop).toHaveBeenCalled();
  expect(client).toHaveBeenCalledTimes(5);
});

it('offers retry for a missing guest track and stops polling when class ends', async () => {
  vi.useFakeTimers();
  const show = vi.fn();
  const verify = vi.fn();
  const status = {
    classroomState: 'OPEN',
    admissionState: 'ADMITTED',
    broadcast: { id: 'one', broadcastState: 'BROADCASTING' },
  };
  const api = vi
    .mocked(apiFetch)
    .mockImplementation(async (path) =>
      path.endsWith('/connect')
        ? json({ ...status, classroomSessionId: 'one', role: 'subscriber' })
        : json(status),
    );
  const cleanup = watchGuestStream(
    'one',
    document.createElement('video'),
    document.createElement('div'),
    show,
    verify,
  );
  await vi.advanceTimersByTimeAsync(16000);
  expect(show).toHaveBeenCalledWith('failed');
  status.classroomState = 'ENDED';
  await vi.advanceTimersByTimeAsync(3000);
  expect(verify).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalledOnce();
  api.mockClear();
  await vi.advanceTimersByTimeAsync(20000);
  expect(api).not.toHaveBeenCalled();
  cleanup();
});

it('shows reconnecting when the guest LiveKit connection drops', async () => {
  const show = vi.fn();
  const status = {
    classroomState: 'OPEN',
    admissionState: 'ADMITTED',
    broadcast: { id: 'one', broadcastState: 'BROADCASTING' },
  };
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path.endsWith('/connect')
      ? json({ ...status, classroomSessionId: 'one', role: 'subscriber' })
      : json(status),
  );
  const cleanup = watchGuestStream(
    'one',
    document.createElement('video'),
    document.createElement('div'),
    show,
    vi.fn(),
  );
  await waitFor(() => expect(events.has('reconnecting')).toBe(true));
  act(() => events.get('reconnecting')?.());
  expect(show).toHaveBeenCalledWith('reconnecting');
  cleanup();
});

it('lets the guest enable audio after playback is blocked', async () => {
  vi.mocked(apiFetch).mockResolvedValue(new Response(null, { status: 503 }));
  render(<GuestPlayer classroomId="one" verify={vi.fn()} />);
  const audioControls = document.querySelector('[data-volume]');
  expect(audioControls).not.toBeNull();
  act(() => audioControls?.dispatchEvent(new Event('soundblocked')));
  expect(screen.getByText(/sound was blocked/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
  expect(screen.queryByText(/sound was blocked/i)).not.toBeInTheDocument();
});

it('clears a missing broadcast on reload before asking for new capture', async () => {
  sessionStorage.setItem('classroomcast.publication.one', 'screen-id');
  client
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(json({ broadcastId: 'one', sfuStatus: 'not_found' }))
    .mockResolvedValueOnce(
      json({
        broadcast: { broadcastState: 'STOPPED' },
        operation: { resultState: 'CONFIRMED' },
      }),
    );
  render(<ScreenCapturePreview classroomId="one" />);
  await screen.findByText('Stopped');
  expect(screen.getByText(/To share again/)).toBeInTheDocument();
  expect(client.mock.calls.at(-1)?.[0]).toBe('/sessions/one/broadcast/stop');
  expect(sessionStorage.getItem('classroomcast.publication.one')).toBeNull();
  expect(capture).not.toHaveBeenCalled();
});

it('does not disconnect a still live track on reload', async () => {
  sessionStorage.setItem('classroomcast.publication.one', 'screen-id');
  client
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(
      json({ broadcastId: 'one', sfuStatus: 'confirmed' }),
    );
  render(<ScreenCapturePreview classroomId="one" />);
  await screen.findByRole('alert');
  expect(client).toHaveBeenCalledTimes(2);
  expect(capture).not.toHaveBeenCalled();
});

it('shows admission when sharing stops and still flags a lost live stream', () => {
  expect(
    getParticipantStatusDisplay('ADMITTED', 'DISCONNECTED', 'STOPPED').label,
  ).toBe('In class');
  expect(
    getParticipantStatusDisplay('ADMITTED', 'DISCONNECTED', 'LIVE').label,
  ).toBe('Reconnecting…');
});

it('pauses and resumes a live broadcast while muting/unmuting tracks and preserving class state (T16.39, T16.40)', async () => {
  const pubMute = vi.fn();
  const pubUnmute = vi.fn();
  publish.mockResolvedValue({
    trackSid: 'screen-id',
    mute: pubMute,
    unmute: pubUnmute,
  });
  grant();
  client
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(
      json({
        sfuStatus: 'confirmed',
        broadcastId: 'one',
        trackSid: 'screen-id',
      }),
    )
    .mockResolvedValueOnce(
      json({
        broadcast: {
          ...broadcast,
          broadcastState: 'PAUSED',
          publicationVersion: 2,
        },
        operation: { resultState: 'CONFIRMED' },
      }),
    )
    .mockResolvedValueOnce(
      json({
        broadcast: {
          ...broadcast,
          broadcastState: 'BROADCASTING',
          publicationVersion: 3,
        },
        operation: { resultState: 'CONFIRMED' },
      }),
    )
    .mockResolvedValueOnce(
      json({
        sfuStatus: 'confirmed',
        broadcastId: 'one',
        trackSid: 'screen-id',
      }),
    );

  const onState = vi.fn();
  render(
    <ScreenCapturePreview classroomId="one" onSharingStateChange={onState} />,
  );
  share();
  await screen.findByText('Live');

  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  await screen.findByText('Paused');
  expect(pubMute).toHaveBeenCalled();
  expect(onState).toHaveBeenCalledWith('PAUSED');

  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  await screen.findByText('Live');
  expect(pubUnmute).toHaveBeenCalled();
  expect(onState).toHaveBeenLastCalledWith('LIVE');
});

it('surfaces pause failure cleanly without dropping live sharing and handles capture ended while paused (T16.54)', async () => {
  const videoTrack = Object.assign(new EventTarget(), {
    stop,
    enabled: true,
    readyState: 'live',
  });
  capture.mockResolvedValueOnce({
    getTracks: () => [videoTrack],
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [],
  });
  grant();
  client
    .mockResolvedValueOnce(json({ broadcast }))
    .mockResolvedValueOnce(
      json({
        sfuStatus: 'confirmed',
        broadcastId: 'one',
        trackSid: 'screen-id',
      }),
    )
    // Pause attempt fails (503) -> stays Live with error alert
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    // Second Pause succeeds
    .mockResolvedValueOnce(
      json({
        broadcast: {
          ...broadcast,
          broadcastState: 'PAUSED',
          publicationVersion: 2,
        },
        operation: { resultState: 'CONFIRMED' },
      }),
    )
    // Stop triggered after capture ended during pause
    .mockResolvedValueOnce(
      json({ broadcast: { ...broadcast, publicationVersion: 2 } }),
    )
    .mockResolvedValueOnce(
      json({
        broadcast: { broadcastState: 'STOPPED' },
        operation: { resultState: 'CONFIRMED' },
      }),
    );

  render(<ScreenCapturePreview classroomId="one" />);
  share();
  await screen.findByText('Live');

  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /Couldn’t pause sharing/,
  );
  expect(screen.getByText('Live')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  await screen.findByText('Paused');

  videoTrack.readyState = 'ended';
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /closed while paused/i,
  );
  await screen.findByText('Stopped');
});

it('captures microphone audio, supports mute/unmute toggle, and handles denied/missing microphone gracefully (T16.42, T16.54)', async () => {
  const micStop = vi.fn();
  const micTrack = Object.assign(new EventTarget(), {
    stop: micStop,
    enabled: true,
    readyState: 'live',
  });
  const getUserMedia = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    .mockRejectedValueOnce(new DOMException('none', 'NotFoundError'))
    .mockResolvedValueOnce({
      getTracks: () => [micTrack],
      getAudioTracks: () => [micTrack],
    });
  vi.stubGlobal('navigator', {
    mediaDevices: { getDisplayMedia: capture, getUserMedia },
  });

  grant();
  client.mockResolvedValueOnce(json({ broadcast })).mockResolvedValueOnce(
    json({
      sfuStatus: 'confirmed',
      broadcastId: 'one',
      trackSid: 'screen-id',
    }),
  );

  render(<ScreenCapturePreview classroomId="one" />);
  // Enable "My microphone" before starting -> denied mic must NOT block live screen share
  fireEvent.click(screen.getByRole('checkbox', { name: /My microphone/i }));
  share();
  await screen.findByText('Live');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /Microphone permission was denied/i,
  );
  expect(screen.queryByText('Mic on')).not.toBeInTheDocument();

  // Retry turning on mic -> NotFoundError surfaces clear message
  fireEvent.click(screen.getByRole('button', { name: 'Turn on mic' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /No microphone was found/i,
  );

  // Third attempt succeeds -> publishes Microphone track and toggles Mute/Unmute
  fireEvent.click(screen.getByRole('button', { name: 'Turn on mic' }));
  await screen.findByText('Mic on');
  expect(publish).toHaveBeenCalledWith(micTrack, { source: 'microphone' });

  const muteBtn = screen.getByRole('button', { name: 'Mute mic' });
  expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(muteBtn);
  await screen.findByText('Mic muted');
  expect(micTrack.enabled).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Unmute mic' }));
  await screen.findByText('Mic on');
  expect(micTrack.enabled).toBe(true);
});

it('falls back gracefully to video-only when browser rejects system audio and classifies browser capabilities (T16.43, T16.54)', async () => {
  expect(
    detectSystemAudioCapability(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0.0.0 Safari/537.36',
    ),
  ).toEqual({ supportsSystemAudio: false, supportsTabAudio: true });
  expect(
    detectSystemAudioCapability(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
    ),
  ).toEqual({ supportsSystemAudio: false, supportsTabAudio: false });
  expect(
    detectSystemAudioCapability(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36',
    ),
  ).toEqual({ supportsSystemAudio: true, supportsTabAudio: true });

  const videoTrack = Object.assign(new EventTarget(), {
    stop,
    enabled: true,
    readyState: 'live',
  });
  capture
    .mockRejectedValueOnce(new DOMException('unsupported', 'NotSupportedError'))
    .mockResolvedValueOnce({
      getTracks: () => [videoTrack],
      getVideoTracks: () => [videoTrack],
      getAudioTracks: () => [],
    });

  grant();
  client.mockResolvedValueOnce(json({ broadcast })).mockResolvedValueOnce(
    json({
      sfuStatus: 'confirmed',
      broadcastId: 'one',
      trackSid: 'screen-id',
    }),
  );

  render(<ScreenCapturePreview classroomId="one" />);
  share();
  await screen.findByText('Live');
  expect(capture).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ audio: true }),
  );
  expect(capture).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ audio: false }),
  );
  expect(
    screen.getByText(/couldn’t include computer sound/i),
  ).toBeInTheDocument();
  expect(screen.getByText('Video only')).toBeInTheDocument();
});

it('updates guest stream immediately on realtime broadcast:state events (T16.52)', async () => {
  const show = vi.fn();
  const status = {
    classroomState: 'OPEN',
    admissionState: 'ADMITTED',
    broadcast: { id: 'one', broadcastState: 'BROADCASTING' },
  };
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path.endsWith('/connect')
      ? json({ ...status, classroomSessionId: 'one', role: 'subscriber' })
      : json(status),
  );

  const cleanup = watchGuestStream(
    'one',
    document.createElement('video'),
    document.createElement('div'),
    show,
    vi.fn(),
  );
  await waitFor(() =>
    expect(vi.mocked(connectRealtime)).toHaveBeenCalledWith(
      { kind: 'guest', classroomId: 'one' },
      expect.any(Object),
    ),
  );

  status.broadcast = { id: 'one', broadcastState: 'PAUSED' };
  act(() => {
    realtimeHandlers.get('broadcast:state')?.({
      classroomSessionId: 'one',
      broadcastId: 'one',
      state: 'PAUSED',
      publicationVersion: 2,
      occurredAt: new Date().toISOString(),
    } satisfies BroadcastStateNotice);
  });
  expect(show).toHaveBeenCalledWith('paused');

  cleanup();
  expect(disconnectRealtime).toHaveBeenCalled();
});
