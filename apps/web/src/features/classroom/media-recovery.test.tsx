import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { staffApiFetch, apiFetch } from '@/shared/lib/api-client';
import { getParticipantStatusDisplay } from './status-helpers';
import { ScreenCapturePreview } from './components/screen-capture-preview';
import { watchGuestStream } from '../guest/guest-stream';
import { GuestPlayer } from '../guest/components/guest-player';

vi.mock('@/shared/lib/api-client', () => ({
  staffApiFetch: vi.fn(),
  apiFetch: vi.fn(),
}));
const publish = vi.fn();
const disconnect = vi.fn();
const events = new Map<string, () => void>();
vi.mock('livekit-client', () => ({
  Room: class {
    localParticipant = { publishTrack: publish };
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
  Track: { Source: { ScreenShare: 'screen', ScreenShareAudio: 'audio' } },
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
  const track = Object.assign(new EventTarget(), { stop });
  capture.mockResolvedValue({
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => [],
  });
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: capture } });
  publish.mockResolvedValue({ trackSid: 'screen-id' });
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
