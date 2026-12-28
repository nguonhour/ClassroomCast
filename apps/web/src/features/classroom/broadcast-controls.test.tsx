import type { ClassroomSharingState } from '@classroomcast/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { staffApiFetch } from '@/shared/lib/api-client';
import { detectBrowserLabel } from './audio-capabilities';
import { BroadcastStatusIndicator } from './components/broadcast-status-indicator';
import { ScreenCapturePreview } from './components/screen-capture-preview';

vi.mock('@/shared/lib/api-client', () => ({
  staffApiFetch: vi.fn(),
}));

const publishTrack = vi.fn();
const unpublishTrack = vi.fn();
const disconnect = vi.fn();
const videoMute = vi.fn();
const videoUnmute = vi.fn();
const micMute = vi.fn();
const micUnmute = vi.fn();

vi.mock('livekit-client', () => ({
  Room: class {
    localParticipant = {
      publishTrack,
      unpublishTrack,
    };
    connect = vi.fn();
    disconnect = disconnect;
    on() {}
  },
  RoomEvent: {
    Disconnected: 'disconnected',
  },
  Track: {
    Source: {
      ScreenShare: 'screen_share',
      ScreenShareAudio: 'screen_share_audio',
      Microphone: 'microphone',
    },
  },
}));

const apiMock = vi.mocked(staffApiFetch);
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function makeFakeTrack(kind: 'video' | 'audio') {
  const target = new EventTarget();
  return Object.assign(target, {
    kind,
    enabled: true,
    readyState: 'live' as MediaStreamTrackState,
    stop: vi.fn(function (this: { readyState: MediaStreamTrackState }) {
      this.readyState = 'ended';
    }),
  });
}

function makeFakeStream(tracks: ReturnType<typeof makeFakeTrack>[]) {
  return {
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
  } as unknown as MediaStream;
}

function mockStartBroadcastSuccess() {
  apiMock
    .mockResolvedValueOnce(json({ broadcast: null }))
    .mockResolvedValueOnce(
      json({
        role: 'publisher',
        token: 'tok',
        livekitUrl: 'ws://localhost:7880',
        roomName: 'classroom-cls-1',
        participantIdentity: 'teacher:u-1',
        expiresAt: '2026-12-25T10:00:00.000Z',
      }),
    )
    .mockResolvedValueOnce(
      json({
        broadcast: {
          id: 'b-1',
          classroomSessionId: 'cls-1',
          sfuRoomReference: 'classroom-cls-1',
          publicationReference: 'screen-sid',
          broadcastState: 'BROADCASTING',
          publicationVersion: 1,
          startedAt: '2026-12-25T08:00:00.000Z',
          endedAt: null,
        },
        operation: {
          id: 'op-start',
          operationId: 'op-1',
          action: 'START_BROADCAST',
          progressState: 'COMPLETED',
          resultState: 'CONFIRMED',
          requestedVersion: null,
          completedAt: '2026-12-25T08:00:00.000Z',
        },
        idempotentReplay: false,
      }),
    )
    .mockResolvedValueOnce(
      json({
        classroomSessionId: 'cls-1',
        broadcastId: 'b-1',
        roomName: 'classroom-cls-1',
        sfuStatus: 'confirmed',
        trackSid: 'screen-sid',
        trackCount: 1,
      }),
    );
}

describe('Teacher broadcast controls UI (T16.44–T16.47)', () => {
  let getDisplayMedia: ReturnType<typeof vi.fn>;
  let getUserMedia: ReturnType<typeof vi.fn>;
  let videoTrack: ReturnType<typeof makeFakeTrack>;
  let micTrack: ReturnType<typeof makeFakeTrack>;

  beforeEach(() => {
    sessionStorage.clear();
    vi.resetAllMocks();

    videoTrack = makeFakeTrack('video');
    micTrack = makeFakeTrack('audio');

    getDisplayMedia = vi.fn().mockResolvedValue(makeFakeStream([videoTrack]));
    getUserMedia = vi.fn().mockResolvedValue(makeFakeStream([micTrack]));

    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      mediaDevices: {
        getDisplayMedia,
        getUserMedia,
      },
    });

    publishTrack.mockImplementation(
      async (_track: MediaStreamTrack, opts: { source: string }) => {
        if (opts.source === 'screen_share') {
          return {
            trackSid: 'screen-sid',
            mute: videoMute,
            unmute: videoUnmute,
          };
        }
        return {
          trackSid: 'mic-sid',
          mute: micMute,
          unmute: micUnmute,
        };
      },
    );
    unpublishTrack.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks for confirmation before stopping a live broadcast and keeps class open (T16.46)', async () => {
    const user = userEvent.setup();
    mockStartBroadcastSuccess();

    render(<ScreenCapturePreview classroomId="cls-1" hasHeroCta />);

    await user.click(screen.getByRole('button', { name: 'Share screen' }));
    expect(await screen.findByText('Live')).toBeInTheDocument();

    const callsBeforeStopClick = apiMock.mock.calls.length;

    // Clicking Stop sharing opens confirmation dialog without calling stop yet.
    await user.click(screen.getByRole('button', { name: 'Stop sharing' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', {
        name: 'Stop sharing your screen?',
      }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/your class stays open and no one is removed/i),
    ).toBeInTheDocument();
    expect(apiMock.mock.calls.length).toBe(callsBeforeStopClick);

    // Keep sharing cancels cleanly.
    await user.click(
      within(dialog).getByRole('button', { name: 'Keep sharing' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(apiMock.mock.calls.length).toBe(callsBeforeStopClick);

    // Confirm stop -> calls broadcast status + verified stop.
    apiMock
      .mockResolvedValueOnce(
        json({
          broadcast: {
            id: 'b-1',
            publicationReference: 'screen-sid',
            publicationVersion: 1,
          },
        }),
      )
      .mockResolvedValueOnce(
        json({
          broadcast: { broadcastState: 'STOPPED' },
          operation: { resultState: 'CONFIRMED' },
        }),
      );

    await user.click(screen.getByRole('button', { name: 'Stop sharing' }));
    const confirmDialog = await screen.findByRole('dialog');
    await user.click(
      within(confirmDialog).getByRole('button', { name: 'Stop sharing' }),
    );

    expect(await screen.findByText('Stopped')).toBeInTheDocument();
    expect(videoTrack.stop).toHaveBeenCalled();
    expect(apiMock.mock.calls.at(-1)?.[0]).toBe(
      '/sessions/cls-1/broadcast/stop',
    );
  });

  it('asks for confirmation before closing a local preview on UI07 (T16.46)', async () => {
    const user = userEvent.setup();
    render(<ScreenCapturePreview />);

    await user.click(screen.getByRole('button', { name: 'Share screen' }));
    expect(await screen.findByText('Local preview')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stop sharing' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/your local preview will close/i),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole('button', { name: 'Stop sharing' }),
    );
    expect(await screen.findByText('Stopped')).toBeInTheDocument();
    expect(videoTrack.stop).toHaveBeenCalled();
  });

  it('renders every SKILL.md §4 broadcast status label and detects browser labels (T16.47)', () => {
    const states: Array<[ClassroomSharingState, string]> = [
      ['NOT_SHARING', 'Not sharing'],
      ['STARTING', 'Starting…'],
      ['LIVE', 'Live'],
      ['PAUSED', 'Paused'],
      ['STOPPING', 'Stopping…'],
      ['STOPPED', 'Stopped'],
      ['PROBLEM', 'Sharing problem'],
    ];

    for (const [sharingState, expectedLabel] of states) {
      const view = render(
        <BroadcastStatusIndicator
          hasMicTrack={false}
          hasSystemAudio={false}
          isStreamActive={sharingState === 'LIVE' || sharingState === 'PAUSED'}
          micMuted={false}
          sharingState={sharingState}
        />,
      );
      expect(screen.getByText(expectedLabel)).toBeInTheDocument();
      view.unmount();
    }

    expect(
      detectBrowserLabel(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome on Windows');
    expect(
      detectBrowserLabel(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      ),
    ).toBe('Safari on Mac');
  });
});
