import type {
  ClassroomRecord,
  EnforcementScopeOption,
  PolicyProfileOption,
  StaffUser,
} from '@classroomcast/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRouter } from '@/app/router';
import { AuthProvider } from '@/features/auth/auth-context';
import { connectRealtime } from '@/shared/lib/realtime';
import { ScreenCapturePreview } from './components/screen-capture-preview';

vi.mock('@/shared/config/env', () => ({
  apiUrl: 'http://localhost:4000/api',
  livekitUrl: 'ws://localhost:7880',
}));

vi.mock('@/shared/lib/realtime', () => ({
  connectRealtime: vi.fn(),
}));

const TEACHER_USER: StaffUser = {
  id: 'u-tch',
  username: 'teacher',
  fullName: 'Sokha Chea',
  roles: ['TCH'],
};

function staffAuthMetadata() {
  const now = Date.now();
  return {
    accessExpiresAt: new Date(now + 15 * 60_000).toISOString(),
    sessionExpiresAt: new Date(now + 8 * 60 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
  };
}

const SAMPLE_SCOPES: EnforcementScopeOption[] = [
  {
    id: 'scope-kit-a',
    name: 'Portable Kit A',
    networkSelector: '10.42.10.0/24',
    wifiSsid: 'KitA-Class',
  },
];

const SAMPLE_PROFILES: PolicyProfileOption[] = [
  {
    id: 'prof-lab',
    name: 'Programming Lab',
    versionNumber: 3,
    summary: 'Blocks AI chat and social media',
  },
];

function makeClassroom(
  overrides: Partial<ClassroomRecord> = {},
): ClassroomRecord {
  return {
    id: 'cls-1',
    title: 'Web Programming — Group A',
    description: 'HTML forms and accessibility',
    capacity: 45,
    scopeId: 'scope-kit-a',
    scopeName: 'Portable Kit A',
    wifiSsid: 'KitA-Class',
    policyProfileId: 'prof-lab',
    policyProfileName: 'Programming Lab',
    admissionMode: 'MANUAL',
    classroomState: 'CREATED',
    sharingState: 'NOT_SHARING',
    networkState: 'NO_RESTRICTIONS',
    joinCode: 'K7Q-42M',
    joinCodeExpiresAt: '2026-12-11T10:00:00.000Z',
    createdAt: '2026-12-11T08:00:00.000Z',
    openedAt: null,
    endedAt: null,
    participants: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderTeacherApp(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Teacher classroom UI, waiting room approvals, and screen capture', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.mocked(connectRealtime).mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows honest API-not-ready state on dashboard when classroom list endpoint returns 404 (no fake data)', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/health')) {
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher');

    expect(
      await screen.findByRole('heading', { name: 'Welcome, Sokha Chea' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        /class management isn’t connected on this server yet/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /test screen sharing/i }),
    ).toHaveAttribute('href', '/teacher/screen-share');
    expect(screen.getAllByText('Running')).toHaveLength(3);
  });

  it('renders active classroom card and list with separate Class, Sharing, and Network chips', async () => {
    const openClass = makeClassroom({
      classroomState: 'OPEN',
      sharingState: 'NOT_SHARING',
      networkState: 'VERIFIED',
      openedAt: '2026-12-11T08:02:00.000Z',
      participants: [
        {
          id: 'p-1',
          displayName: 'Bopha Heng',
          admissionState: 'ADMITTED',
          connectionState: 'CONNECTED',
          requestedAt: '2026-12-11T08:03:00.000Z',
          admittedAt: '2026-12-11T08:03:10.000Z',
          rejectedAt: null,
        },
        {
          id: 'p-2',
          displayName: 'Dara Kim',
          admissionState: 'PENDING',
          connectionState: 'CONNECTED',
          requestedAt: '2026-12-11T08:04:00.000Z',
          admittedAt: null,
          rejectedAt: null,
        },
      ],
    });

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/health')) {
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      }
      if (url.endsWith('/sessions')) return jsonResponse([openClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher');

    expect(
      await screen.findByRole('heading', { name: 'Web Programming — Group A' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Class open').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Not sharing')).toBeInTheDocument();
    expect(
      screen.getAllByText('Restrictions verified').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('K7Q-42M')).toBeInTheDocument();
  });

  it('validates title and capacity (1-150) and submits create classroom form to POST /api/sessions', async () => {
    const user = userEvent.setup();
    let capturedBody: unknown = null;
    const created = makeClassroom({
      id: 'cls-new',
      title: 'Database Systems',
      capacity: 60,
      admissionMode: 'AUTO',
    });

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions') && init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body));
        return jsonResponse(created, 201);
      }
      if (url.endsWith('/sessions')) return jsonResponse([]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/new');

    await screen.findByRole('option', {
      name: /portable kit a/i,
    });

    const capacityInput = screen.getByLabelText('Seats');
    await user.clear(capacityInput);
    await user.type(capacityInput, '151');
    await user.click(screen.getByRole('button', { name: 'Create class' }));

    expect(
      screen.getByText('Give the class a title students will recognise.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter a whole number from 1 to 150.'),
    ).toBeInTheDocument();
    expect(capturedBody).toBeNull();

    await user.type(screen.getByLabelText('Class title'), 'Database Systems');
    await user.clear(capacityInput);
    await user.type(capacityInput, '60');
    await user.click(
      screen.getByRole('radio', { name: /code only — automatic/i }),
    );
    await user.click(screen.getByRole('button', { name: 'Create class' }));

    expect(
      await screen.findByText('Class created — not started'),
    ).toBeInTheDocument();
    expect(capturedBody).toEqual({
      title: 'Database Systems',
      capacity: 60,
      scopeId: 'scope-kit-a',
      policyProfileId: null,
      admissionMode: 'AUTO',
    });
    expect(
      screen.getByRole('link', { name: 'See joining information' }),
    ).toHaveAttribute('href', '/teacher/classes/cls-new');
  });

  it('displays join code + offline QR, edits details, starts class, and ends class showing separate closure tracks', async () => {
    const user = userEvent.setup();
    let current = makeClassroom({ classroomState: 'CREATED' });

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([current]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (url.endsWith('/sessions/cls-1') && init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body)) as {
          title?: string;
          capacity?: number;
        };
        current = {
          ...current,
          title: patch.title ?? current.title,
          capacity: patch.capacity ?? current.capacity,
        };
        return jsonResponse(current);
      }
      if (url.endsWith('/sessions/cls-1/start') && init?.method === 'POST') {
        current = {
          ...current,
          classroomState: 'OPEN',
          networkState: 'VERIFIED',
          openedAt: '2026-12-11T08:05:00.000Z',
        };
        return jsonResponse(current);
      }
      if (url.endsWith('/sessions/cls-1/end') && init?.method === 'POST') {
        current = {
          ...current,
          classroomState: 'ENDED',
          sharingState: 'NOT_SHARING',
          networkState: 'RESTORED',
          endedAt: '2026-12-11T09:05:00.000Z',
        };
        return jsonResponse(current);
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1');

    expect(await screen.findByTestId('join-code-value')).toHaveTextContent(
      'K7Q-42M',
    );
    const qrContainer = screen.getByRole('img', {
      name: /qr code that opens/i,
    });
    expect(qrContainer.querySelector('svg')).not.toBeNull();

    // Edit classroom details (T13.29)
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const editTitle = screen.getByLabelText('Class title');
    await user.clear(editTitle);
    await user.type(editTitle, 'Web Programming — Updated');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByRole('heading', { name: 'Web Programming — Updated' }),
    ).toBeInTheDocument();

    // Start class (T13.33)
    await user.click(screen.getByRole('button', { name: 'Start class' }));
    expect(await screen.findByText('Class open')).toBeInTheDocument();
    expect(screen.getByText('Restrictions verified')).toBeInTheDocument();

    // End class confirmation dialog (T13.34) -> UI14 separate closure tracks
    await user.click(screen.getByRole('button', { name: 'End class…' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(
        'Screen sharing stops and every student loses access.',
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'End class' }));

    expect(await screen.findByText('1 · Class closure')).toBeInTheDocument();
    expect(screen.getByText('2 · Network restore')).toBeInTheDocument();
    expect(
      screen.getByText('Prior network rules restored and verified.'),
    ).toBeInTheDocument();
  });

  it('cancels an unstarted class via confirmation dialog and DELETE /api/sessions/:id', async () => {
    const user = userEvent.setup();
    let deleted = false;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/health')) {
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      }
      if (url.endsWith('/sessions/cls-1') && init?.method === 'DELETE') {
        deleted = true;
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/sessions')) {
        return jsonResponse(deleted ? [] : [makeClassroom()]);
      }
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1');

    await user.click(
      await screen.findByRole('button', { name: 'Cancel class…' }),
    );
    const dialog = screen.getByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Cancel class' }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Welcome, Sokha Chea' }),
    ).toBeInTheDocument();
    expect(deleted).toBe(true);
  });

  it('approves, rejects, handles 409 conflicts, refreshes waiting list, and marks disconnected students as Reconnecting', async () => {
    const user = userEvent.setup();
    const actionRequests: Array<{ url: string; body: unknown }> = [];

    const initialClass = makeClassroom({
      classroomState: 'OPEN',
      networkState: 'VERIFIED',
      openedAt: '2026-12-11T08:00:00.000Z',
      participants: [
        {
          id: 'p-admitted',
          displayName: 'Rithy Sok',
          admissionState: 'ADMITTED',
          connectionState: 'DISCONNECTED',
          requestedAt: '2026-12-11T08:01:00.000Z',
          admittedAt: '2026-12-11T08:01:20.000Z',
          rejectedAt: null,
        },
        {
          id: 'p-wait-1',
          displayName: 'Dara Kim',
          admissionState: 'PENDING',
          connectionState: 'CONNECTED',
          requestedAt: '2026-12-11T08:02:00.000Z',
          admittedAt: null,
          rejectedAt: null,
        },
        {
          id: 'p-wait-2',
          displayName: 'Sreyneang Ouk',
          admissionState: 'PENDING',
          connectionState: 'CONNECTED',
          requestedAt: '2026-12-11T08:03:00.000Z',
          admittedAt: null,
          rejectedAt: null,
        },
        {
          id: 'p-wait-full',
          displayName: 'Visal Chan',
          admissionState: 'PENDING',
          connectionState: 'CONNECTED',
          requestedAt: '2026-12-11T08:04:00.000Z',
          admittedAt: null,
          rejectedAt: null,
        },
      ],
    });

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([initialClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);

      if (url.endsWith('/participants/p-wait-1/actions')) {
        actionRequests.push({ url, body: JSON.parse(String(init?.body)) });
        return jsonResponse({
          participantId: 'p-wait-1',
          admissionState: 'ADMITTED',
          admittedAt: '2026-12-11T08:05:00.000Z',
        });
      }
      if (url.endsWith('/participants/p-wait-2/actions')) {
        actionRequests.push({ url, body: JSON.parse(String(init?.body)) });
        return jsonResponse({
          participantId: 'p-wait-2',
          admissionState: 'REJECTED',
          rejectedAt: '2026-12-11T08:05:10.000Z',
        });
      }
      if (url.endsWith('/participants/p-wait-full/actions')) {
        actionRequests.push({ url, body: JSON.parse(String(init?.body)) });
        return jsonResponse({ code: 'CLASS_FULL' }, 409);
      }
      if (url.endsWith('/sessions/cls-1')) {
        return jsonResponse({
          ...initialClass,
          participants: [
            ...initialClass.participants.filter(
              (p) => p.id !== 'p-wait-1' && p.id !== 'p-wait-2',
            ),
            {
              id: 'p-wait-new',
              displayName: 'Kanha Prak',
              admissionState: 'PENDING',
              connectionState: 'CONNECTED',
              requestedAt: '2026-12-11T08:06:00.000Z',
              admittedAt: null,
              rejectedAt: null,
            },
          ],
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1/live');

    // Disconnected admitted student stays in class as "Reconnecting…" (SKILL.md §4)
    expect(await screen.findByText('Rithy Sok')).toBeInTheDocument();
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument();

    // Approve Dara Kim -> live POST /api/sessions/cls-1/participants/p-wait-1/actions
    await user.click(screen.getByRole('button', { name: 'Admit Dara Kim' }));
    expect(
      await screen.findByText('Dara Kim admitted to the class.'),
    ).toBeInTheDocument();

    // Reject Sreyneang Ouk -> live POST /api/sessions/cls-1/participants/p-wait-2/actions
    await user.click(
      screen.getByRole('button', { name: 'Reject Sreyneang Ouk' }),
    );
    expect(
      await screen.findByText('Sreyneang Ouk declined.'),
    ).toBeInTheDocument();

    // 409 CLASS_FULL keeps Visal Chan waiting and announces honest alert
    await user.click(screen.getByRole('button', { name: 'Admit Visal Chan' }));
    expect(
      await screen.findByText(/class is full\. increase seats/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Visal Chan')).toBeInTheDocument();

    // Refresh waiting list (T13.72) pulls newly arrived Kanha Prak
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    expect(await screen.findByText('Kanha Prak')).toBeInTheDocument();

    expect(actionRequests).toEqual([
      {
        url: 'http://localhost:4000/api/sessions/cls-1/participants/p-wait-1/actions',
        body: { action: 'APPROVE' },
      },
      {
        url: 'http://localhost:4000/api/sessions/cls-1/participants/p-wait-2/actions',
        body: { action: 'REJECT' },
      },
      {
        url: 'http://localhost:4000/api/sessions/cls-1/participants/p-wait-full/actions',
        body: { action: 'APPROVE' },
      },
    ]);
  });

  it('captures screen preview via getDisplayMedia, stops tracks cleanly, and handles cancellation & browser stop bar (T13.80, T13.87)', async () => {
    const user = userEvent.setup();
    const stateHistory: string[] = [];

    const endedListeners: Array<() => void> = [];
    const videoTrackStop = vi.fn();
    const audioTrackStop = vi.fn();

    const fakeStream = {
      getTracks: () => [{ stop: videoTrackStop }, { stop: audioTrackStop }],
      getVideoTracks: () => [
        {
          stop: videoTrackStop,
          addEventListener: (event: string, listener: () => void) => {
            if (event === 'ended') endedListeners.push(listener);
          },
          removeEventListener: vi.fn(),
        },
      ],
      getAudioTracks: () => [{ stop: audioTrackStop }],
    } as unknown as MediaStream;

    const getDisplayMediaMock = vi
      .fn()
      // First attempt: user cancels browser picker (NotAllowedError)
      .mockRejectedValueOnce(
        new DOMException('Permission denied', 'NotAllowedError'),
      )
      // Second attempt: user selects a screen with audio
      .mockResolvedValueOnce(fakeStream);

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: getDisplayMediaMock },
    });

    render(
      <ScreenCapturePreview
        hasHeroCta
        onSharingStateChange={(next) => stateHistory.push(next)}
      />,
    );

    // 1. Cancel picker -> calm status, remains Not sharing
    await user.click(screen.getByRole('button', { name: 'Share screen' }));
    expect(
      await screen.findByText(/you cancelled screen selection/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/allow screen sharing in your browser permissions/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Not sharing')).toBeInTheDocument();

    // 2. Preview succeeds -> local preview chip + Audio included + <video>.srcObject bound
    await user.click(screen.getByRole('button', { name: 'Share screen' }));
    expect(await screen.findByText('Local preview')).toBeInTheDocument();
    expect(screen.getByText('Audio included')).toBeInTheDocument();
    const videoEl = screen.getByLabelText(
      /live preview of the screen you are sharing/i,
    ) as HTMLVideoElement;
    expect(videoEl.srcObject).toBe(fakeStream);

    // 3. Browser native "Stop sharing" bar fires track 'ended' -> Stopped cleanly
    act(() => {
      endedListeners.forEach((fn) => fn());
    });

    await waitFor(() => {
      expect(screen.getByText('Stopped')).toBeInTheDocument();
    });
    expect(videoTrackStop).toHaveBeenCalled();
    expect(audioTrackStop).toHaveBeenCalled();
    expect(stateHistory).toEqual([
      'STARTING',
      'NOT_SHARING',
      'STARTING',
      'NOT_SHARING',
      'STOPPED',
    ]);
  });

  it('shows unsupported browser message when getDisplayMedia is unavailable', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });

    render(<ScreenCapturePreview />);

    await user.click(screen.getByRole('button', { name: 'Share screen' }));
    expect(await screen.findByText('Sharing problem')).toBeInTheDocument();
    expect(
      screen.getByText(/this browser cannot share a screen here/i),
    ).toBeInTheDocument();
  });

  it('handles hidden join code after refresh and restores code + QR via POST /api/sessions/:id/join-code/rotate', async () => {
    const user = userEvent.setup();
    const reloadedClass = makeClassroom({
      joinCode: '',
      wifiSsid: '',
    });

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([reloadedClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (
        url.endsWith('/sessions/cls-1/join-code/rotate') &&
        init?.method === 'POST'
      ) {
        return jsonResponse({
          code: 'R9P-55X',
          expiresAt: '2026-12-12T12:00:00.000Z',
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1');

    expect(await screen.findByTestId('join-code-value')).toHaveTextContent(
      'Replace the code to show it again.',
    );
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeDisabled();
    // Falls back to scopeName when wifiSsid is empty.
    expect(screen.getByText('Portable Kit A')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Replace code' }));

    expect(await screen.findByTestId('join-code-value')).toHaveTextContent(
      'R9P-55X',
    );
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeEnabled();
  });

  it('shows busy-kits notice when GET /api/scopes succeeds with an empty list', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([makeClassroom()]);
      if (url.endsWith('/scopes')) return jsonResponse([]);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/new');

    expect(
      await screen.findByText(
        /all your portable kits currently have an active class/i,
      ),
    ).toBeInTheDocument();
  });

  it('maps start 409 conflicts to plain-English alerts and preserves the in-memory join code when start returns empty joinCode', async () => {
    const user = userEvent.setup();
    let startCalls = 0;
    const baseClass = makeClassroom({
      classroomState: 'CREATED',
      joinCode: 'K7Q-42M',
    });

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([baseClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (url.endsWith('/sessions/cls-1/start') && init?.method === 'POST') {
        startCalls += 1;
        if (startCalls === 1) {
          return jsonResponse(
            { message: 'Restriction enforcement has not been verified' },
            409,
          );
        }
        if (startCalls === 2) {
          return jsonResponse(
            { message: 'Check network scope access and join code expiry' },
            409,
          );
        }
        // Live POST /api/sessions/:id/start returns hash-only joinCode: ''
        return jsonResponse({
          ...baseClass,
          classroomState: 'OPEN',
          openedAt: '2026-12-15T03:00:00.000Z',
          joinCode: '',
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1');

    const startButton = await screen.findByRole('button', {
      name: 'Start class',
    });

    // 1. Restriction profile unverified -> plain-English action guidance
    await user.click(startButton);
    expect(
      await screen.findByText(
        /edit the class to choose no restrictions, then press start class/i,
      ),
    ).toBeInTheDocument();

    // 2. Scope revoked or code expired -> plain-English guidance
    await user.click(startButton);
    expect(
      await screen.findByText(
        /replace the join code if it expired, or check with it/i,
      ),
    ).toBeInTheDocument();

    // 3. Start succeeds -> OPEN state and in-memory join code preserved
    await user.click(startButton);
    expect(await screen.findByText('Class open')).toBeInTheDocument();
    expect(screen.getByTestId('join-code-value')).toHaveTextContent('K7Q-42M');
  });

  it('handles ENDING unresolved media closure on End class and retries POST /api/sessions/:id/end until ENDED frees the scope', async () => {
    const user = userEvent.setup();
    let endCalls = 0;
    let scopesCalls = 0;
    const openClass = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-15T03:00:00.000Z',
      policyProfileId: null,
      policyProfileName: null,
      networkState: 'NO_RESTRICTIONS',
    });

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([openClass]);
      if (url.endsWith('/scopes')) {
        scopesCalls += 1;
        return jsonResponse(SAMPLE_SCOPES);
      }
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (url.endsWith('/sessions/cls-1/end') && init?.method === 'POST') {
        endCalls += 1;
        if (endCalls === 1) {
          return jsonResponse({
            ...openClass,
            classroomState: 'ENDING',
            sharingState: 'PROBLEM',
            mediaClosureUnresolved: true,
            endedAt: null,
            joinCode: '',
          });
        }
        return jsonResponse({
          ...openClass,
          classroomState: 'ENDED',
          sharingState: 'STOPPED',
          mediaClosureUnresolved: false,
          endedAt: '2026-12-15T03:15:00.000Z',
          joinCode: '',
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1');

    await user.click(await screen.findByRole('button', { name: 'End class…' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'End class' }));

    // First response: ENDING + mediaClosureUnresolved -> hides edit/projector, shows Retry closing class
    expect(
      await screen.findByText(
        'Screen sharing closure hasn’t been confirmed yet.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('Class ending — cleanup unresolved').length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.queryByRole('button', { name: 'Edit details' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Show on projector' }),
    ).not.toBeInTheDocument();
    expect(scopesCalls).toBe(1);

    // Retry closing class -> calls POST /api/sessions/cls-1/end again -> ENDED and refreshes free scopes
    await user.click(
      screen.getByRole('button', { name: 'Retry closing class' }),
    );
    expect(
      await screen.findByText('Screen sharing stopped and join code closed.'),
    ).toBeInTheDocument();
    expect(endCalls).toBe(2);
    await waitFor(() => expect(scopesCalls).toBe(2));
  });

  it('highlights an ENDING class with unresolved cleanup on the dashboard', async () => {
    const endingClass = makeClassroom({
      classroomState: 'ENDING',
      mediaClosureUnresolved: true,
      sharingState: 'PROBLEM',
      joinCode: '',
      openedAt: '2026-12-15T03:00:00.000Z',
    });

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/health')) {
        return jsonResponse({
          status: 'ok',
          checks: { database: 'up', redis: 'up', livekit: 'up' },
        });
      }
      if (url.endsWith('/sessions')) return jsonResponse([endingClass]);
      if (url.endsWith('/scopes')) return jsonResponse([]);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher');

    expect(
      await screen.findByRole('heading', { name: 'Web Programming — Group A' }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('Class ending — cleanup unresolved').length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole('link', { name: 'Finish closing class' }),
    ).toHaveAttribute('href', '/teacher/classes/cls-1');
  });

  it('updates the teacher waiting list and sidebar badge immediately on Socket.IO admission:requested (T13.72)', async () => {
    const openClass = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [],
    });
    const withNewRequest = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [
        {
          id: 'p-new',
          displayName: 'Kanha Prak',
          admissionState: 'PENDING',
          connectionState: 'DISCONNECTED',
          requestedAt: '2026-12-16T06:02:00.000Z',
          admittedAt: null,
          rejectedAt: null,
        },
      ],
    });

    let detailCalls = 0;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([openClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (url.endsWith('/sessions/cls-1')) {
        detailCalls += 1;
        return jsonResponse(withNewRequest);
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1/live');

    expect(await screen.findByText('Nobody is waiting.')).toBeInTheDocument();
    await waitFor(() =>
      expect(vi.mocked(connectRealtime)).toHaveBeenCalledTimes(1),
    );
    const [scope, handlers] = vi.mocked(connectRealtime).mock.calls[0];
    expect(scope).toEqual({ kind: 'staff' });

    const callsBeforeNotice = detailCalls;

    // Unrelated classroom notice does not trigger a refetch.
    act(() => {
      handlers?.['admission:requested']?.({
        classroomSessionId: 'cls-other',
        participantId: 'p-other',
      });
    });
    expect(detailCalls).toBe(callsBeforeNotice);

    // Matching classroom notice immediately refetches and updates list + badge.
    act(() => {
      handlers?.['admission:requested']?.({
        classroomSessionId: 'cls-1',
        participantId: 'p-new',
      });
    });

    expect(await screen.findByText('Kanha Prak')).toBeInTheDocument();
    expect(screen.getByText('1 waiting')).toBeInTheDocument();
    expect(detailCalls).toBe(callsBeforeNotice + 1);
    const liveNavLinks = screen.getAllByRole('link', { name: /live class/i });
    expect(liveNavLinks.some((link) => link.textContent?.includes('1'))).toBe(
      true,
    );
  });

  it('updates waiting and admitted lists on admission:approved / admission:rejected and ignores stale refreshes (T13.72)', async () => {
    const user = userEvent.setup();
    const pendingStudent = {
      id: 'p-kanha',
      displayName: 'Kanha Prak',
      admissionState: 'PENDING' as const,
      connectionState: 'DISCONNECTED' as const,
      requestedAt: '2026-12-16T06:02:00.000Z',
      admittedAt: null,
      rejectedAt: null,
    };
    const waitingSecond = {
      id: 'p-srey',
      displayName: 'Sreyneang Ouk',
      admissionState: 'PENDING' as const,
      connectionState: 'DISCONNECTED' as const,
      requestedAt: '2026-12-16T06:03:00.000Z',
      admittedAt: null,
      rejectedAt: null,
    };

    const initialClass = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [pendingStudent, waitingSecond],
    });
    const afterApproved = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [
        {
          ...pendingStudent,
          admissionState: 'ADMITTED',
          connectionState: 'CONNECTED',
          admittedAt: '2026-12-16T06:04:00.000Z',
        },
        waitingSecond,
      ],
    });
    const afterRejected = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [
        {
          ...pendingStudent,
          admissionState: 'ADMITTED',
          connectionState: 'CONNECTED',
          admittedAt: '2026-12-16T06:04:00.000Z',
        },
        {
          ...waitingSecond,
          admissionState: 'REJECTED',
          rejectedAt: '2026-12-16T06:05:00.000Z',
        },
      ],
    });

    let resolveStaleRefresh!: (response: Response) => void;
    let phase: 'initial' | 'stale' | 'approved' | 'rejected' = 'initial';

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([initialClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (url.endsWith('/sessions/cls-1')) {
        if (phase === 'initial') {
          return jsonResponse(initialClass);
        }
        if (phase === 'stale') {
          phase = 'approved';
          return new Promise<Response>((resolve) => {
            resolveStaleRefresh = resolve;
          });
        }
        if (phase === 'approved') {
          phase = 'rejected';
          return jsonResponse(afterApproved);
        }
        return jsonResponse(afterRejected);
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1/live');

    expect(await screen.findByText('Kanha Prak')).toBeInTheDocument();
    expect(screen.getByText('2 waiting')).toBeInTheDocument();
    const [, handlers] = vi.mocked(connectRealtime).mock.calls[0];

    // Start slow refresh #1, then receive admission:approved before #1 resolves.
    phase = 'stale';
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    act(() => {
      handlers?.['admission:approved']?.({
        classroomSessionId: 'cls-1',
        participantId: 'p-kanha',
      });
    });

    expect(await screen.findByText('1 waiting')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'In class · 1 of 45' }),
    ).toBeInTheDocument();

    // Resolving the older stale refresh #1 must NOT revert Kanha back to waiting.
    await act(async () => {
      resolveStaleRefresh(jsonResponse(initialClass));
    });
    expect(screen.getByText('1 waiting')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'In class · 1 of 45' }),
    ).toBeInTheDocument();

    // Receive admission:rejected -> Sreyneang leaves waiting list.
    act(() => {
      handlers?.['admission:rejected']?.({
        classroomSessionId: 'cls-1',
        participantId: 'p-srey',
      });
    });
    expect(await screen.findByText('Nobody is waiting.')).toBeInTheDocument();
    expect(screen.queryByText('Sreyneang Ouk')).not.toBeInTheDocument();
  });

  it('refreshes active classrooms when Socket.IO emits session:ready after reconnect (T13.72)', async () => {
    const initialClass = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [],
    });
    const afterReconnect = makeClassroom({
      classroomState: 'OPEN',
      openedAt: '2026-12-16T06:00:00.000Z',
      participants: [
        {
          id: 'p-missed',
          displayName: 'Dara Kim',
          admissionState: 'PENDING',
          connectionState: 'DISCONNECTED',
          requestedAt: '2026-12-16T06:01:00.000Z',
          admittedAt: null,
          rejectedAt: null,
        },
      ],
    });

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me'))
        return jsonResponse({ ...TEACHER_USER, ...staffAuthMetadata() });
      if (url.endsWith('/sessions')) return jsonResponse([initialClass]);
      if (url.endsWith('/scopes')) return jsonResponse(SAMPLE_SCOPES);
      if (url.endsWith('/policy-profiles'))
        return jsonResponse(SAMPLE_PROFILES);
      if (url.endsWith('/sessions/cls-1')) return jsonResponse(afterReconnect);
      return jsonResponse({ message: 'Not Found' }, 404);
    });

    renderTeacherApp('/teacher/classes/cls-1/live');

    expect(await screen.findByText('Nobody is waiting.')).toBeInTheDocument();
    const [, handlers] = vi.mocked(connectRealtime).mock.calls[0];

    act(() => {
      handlers?.['session:ready']?.({ kind: 'staff' });
    });

    expect(await screen.findByText('Dara Kim')).toBeInTheDocument();
    expect(screen.getByText('1 waiting')).toBeInTheDocument();
  });
});
